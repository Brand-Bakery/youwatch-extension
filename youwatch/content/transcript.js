// Transcript drawer on the watch page: read, search, follow along, click a line to jump, copy, download, save.
// Summary tab: Chrome's on-device AI (Gemini Nano) first, YouTube's own "Ask" as a one-click upgrade.
//
// How the transcript arrives (tested 2026-11-01): YouTube rejects hand-made transcript requests, so YouWatch
// opens YouTube's own transcript panel off-screen, takes the segments (from the network via transcript-main.js,
// or from the panel's DOM), and closes it again.
// Saved transcripts live in chrome.storage.local "transcripts": { [videoId]: { title, channel, savedAt, src, segs: [[sec, text]], summary } }.
window.YW = window.YW || {};
YW.transcript = (() => {
  const ui = YW.ui;
  const fmt = (s) => (ui && ui.fmtTime ? ui.fmtTime(s) : String(Math.floor(s)));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const toSec = (t) => String(t).split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
  const vidNow = () => (location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") : null);
  const video = () => document.querySelector("#movie_player video, video.html5-main-video, video");

  const ICON = {
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    follow: '<path d="M12 5v14M5 12l7 7 7-7"/>',
    send: '<path d="M12 19V5M5 12l7-7 7 7"/>'
  };
  const ic = (name, size = 18) => (ICON[name]
    ? `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`
    : YW.icon(name, size));

  // ---------- state ----------
  const S = { vid: null, title: "", channel: "", segs: null, src: "", loading: null, err: "", open: false, tab: "text",
    q: "", follow: true, active: -1, saved: false, summary: null, sumBusy: "", sumErr: "", loadingVid: null, needsClick: false };
  let domVid = null; // which video the transcript segments in YouTube's DOM belong to
  const captured = new Map(); // vid -> segs seen on the wire
  const sums = new Map();     // vid -> summary for unsaved transcripts (this tab only)

  window.addEventListener("message", (e) => {
    const d = e.source === window && e.data && e.data.ywTx;
    if (d && d.vid && Array.isArray(d.segs) && d.segs.length) captured.set(d.vid, d.segs);
  });

  // YouTube's panels stay invisible while YouWatch borrows them. They must stay inside the viewport:
  // off-screen, YouTube never renders the segments.
  function pageCss() {
    if (document.getElementById("yw-tx-page")) return;
    const st = document.createElement("style");
    st.id = "yw-tx-page";
    st.textContent = `
      html.yw-tx-busy ytd-engagement-panel-section-list-renderer[target-id="PAmodern_transcript_view"],
      html.yw-tx-busy ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"],
      html.yw-ask-busy ytd-engagement-panel-section-list-renderer[target-id="PAyouchat"] {
        position: fixed !important; left: 0 !important; top: 0 !important; width: 420px !important; height: 85vh !important;
        opacity: 0 !important; pointer-events: none !important; z-index: -1 !important; }`;
    (document.head || document.documentElement).appendChild(st);
  }

  function meta() {
    const t = document.querySelector("ytd-watch-metadata #title h1, ytd-watch-metadata h1")?.textContent?.trim();
    const c = document.querySelector("ytd-watch-metadata #owner #channel-name a, ytd-video-owner-renderer #channel-name a")?.textContent?.trim();
    return { title: t || document.title.replace(/ - YouTube$/, ""), channel: c || "" };
  }

  // ---------- fetching ----------
  const SEG_SEL = "transcript-segment-view-model, ytd-transcript-segment-renderer";
  const panels = () => [...document.querySelectorAll('ytd-engagement-panel-section-list-renderer[target-id="PAmodern_transcript_view"], ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]')];

  function readDom() {
    const out = [];
    for (const el of document.querySelectorAll(SEG_SEL)) {
      let ts = el.querySelector(".segment-timestamp, .ytwTranscriptSegmentViewModelTimestamp")?.textContent?.trim();
      let tx = el.querySelector(".segment-text, span[role='text']")?.textContent;
      if (!ts) ts = (el.innerText.match(/^\s*(\d+(?::\d{2}){1,2})/) || [])[1];
      if (!tx) {
        // New layout: the longest leaf text that is not the time or its spoken label ("1 minute, 5 seconds").
        let best = "";
        for (const n of el.querySelectorAll("span, div, yt-formatted-string")) {
          if (n.children.length) continue;
          const s = n.textContent.trim();
          if (!s || /^\d+(?::\d{2}){1,2}$/.test(s) || /^\d+ (hour|minute|second)s?\b/.test(s)) continue;
          if (s.length > best.length) best = s;
        }
        tx = best;
      }
      tx = String(tx || "").replace(/\s+/g, " ").trim();
      if (ts && tx) out.push([toSec(ts), tx]);
    }
    return out;
  }
  function closePanels() {
    for (const p of panels()) {
      if (p.getAttribute("visibility") !== "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED") continue;
      p.querySelector('#visibility-button button, button[aria-label*="Close" i]')?.click();
    }
  }

  async function fromPanel(vid) {
    // Right after a page load YouTube may not have built the description yet.
    let btn = null;
    for (let i = 0; i < 30 && !(btn = document.querySelector("ytd-video-description-transcript-section-renderer button")); i++) await sleep(200);
    if (!btn) throw new Error("This video has no transcript.");
    pageCss();
    document.documentElement.classList.add("yw-tx-busy");
    // After an in-page navigation YouTube can keep the previous video's segments for a moment.
    const stale = domVid !== vid ? (document.querySelector(SEG_SEL)?.textContent || null) : null;
    try {
      btn.click();
      let n = 0, prev = -1, still = 0;
      for (let i = 0; i < 100; i++) {
        await sleep(150);
        if (captured.has(vid)) return { segs: captured.get(vid), src: "network" };
        n = document.querySelectorAll(SEG_SEL).length;
        if (!n) continue;
        if (stale && document.querySelector(SEG_SEL)?.textContent === stale && i < 60) continue;
        // Long videos may render lazily, so keep scrolling the panel until the count stops growing.
        const list = document.querySelector(SEG_SEL)?.closest("#segments-container, #body, [class*=scroll], #contents")?.parentElement;
        if (list) list.scrollTop = list.scrollHeight;
        if (n === prev) { if (++still >= 4) break; } else still = 0;
        prev = n;
      }
      if (captured.has(vid)) return { segs: captured.get(vid), src: "network" };
      const segs = readDom();
      if (!segs.length) throw new Error("YouTube didn't return a transcript for this video.");
      domVid = vid;
      return { segs, src: "panel" };
    } finally {
      closePanels();
      document.documentElement.classList.remove("yw-tx-busy");
    }
  }

  // panel: may click YouTube's transcript panel. Only true when the person clicked something.
  async function load(vid, panel = true) {
    if (S.loading && S.loadingVid === vid) return S.loading;
    S.loadingVid = vid; S.needsClick = false;
    const job = (async () => {
      const { transcripts = {} } = await chrome.storage.local.get("transcripts");
      const hit = transcripts[vid];
      if (hit && hit.segs && hit.segs.length) return { segs: hit.segs, src: hit.src || "saved", saved: true, summary: hit.summary || null };
      if (captured.has(vid)) return { segs: captured.get(vid), src: "network" };
      if (!panel) return null;
      return fromPanel(vid);
    })();
    S.loading = job;
    try {
      const r = await job;
      if (S.vid !== vid) return;
      if (!r) { S.needsClick = true; return; }
      S.segs = r.segs; S.src = r.src; S.saved = !!r.saved; S.summary = r.summary || sums.get(vid) || null; S.err = "";
    } catch (e) {
      if (S.vid === vid) { S.segs = []; S.err = e.message || String(e); }
    } finally {
      if (S.loadingVid === vid) { S.loading = null; S.loadingVid = null; }
      if (S.vid === vid) render();
    }
  }

  // ---------- saving and export ----------
  async function save(on) {
    if (!S.segs || !S.segs.length) return;
    const vid = S.vid;
    await YW.store.update("transcripts", (all) => {
      all = all || {};
      if (on) all[vid] = { title: S.title, channel: S.channel, savedAt: Date.now(), src: S.src, segs: S.segs, summary: S.summary || undefined };
      else delete all[vid];
      return all;
    });
    S.saved = on;
    render();
    toast(on ? "Transcript saved" : "Removed from saved");
  }
  // Paragraphs every minute or so, broken at sentence ends, so pasted text reads like prose.
  function paragraphs() {
    const out = [];
    let cur = null;
    for (const [t, s] of S.segs) {
      if (!cur || (t - cur.t > 60 && /[.?!]["')\]]?$/.test(cur.text)) || t - cur.t > 120) { cur = { t, text: s }; out.push(cur); }
      else cur.text += " " + s;
    }
    return out;
  }
  const plain = () => paragraphs().map((p) => p.text).join("\n\n");
  const timed = () => S.segs.map(([t, s]) => `[${fmt(t)}] ${s}`).join("\n");
  const url = (t) => `https://www.youtube.com/watch?v=${S.vid}${t ? `&t=${Math.floor(t)}s` : ""}`;
  const CUT_TX = !!(globalThis.YW_BUILD && YW_BUILD.cut && YW_BUILD.cut.transcriptExport);
  // @cut:transcriptExport start
  function markdown() {
    const head = `# ${S.title}\n\n${S.channel ? S.channel + " · " : ""}${url()}\n\n`;
    const sum = S.summary ? `## Summary\n\n${summaryText(S.summary)}\n\n` : "";
    return head + sum + "## Transcript\n\n" + paragraphs().map((p) => `**[${fmt(p.t)}](${url(p.t)})** ${p.text}`).join("\n\n") + "\n";
  }
  // @cut:transcriptExport end
  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg); } catch (e) { toast("Copy was blocked. Click the page and try again."); }
  }
  // @cut:transcriptExport start
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([markdown()], { type: "text/markdown" }));
    a.download = (S.title || S.vid).replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) + ".md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  // @cut:transcriptExport end

  // ---------- summaries ----------
  function summaryText(sm) {
    if (!sm) return "";
    if (sm.src === "ask") return sm.text;
    return [sm.tldr, ...(sm.sections || []).map((x) => `[${fmt(x.t)}]\n` + x.points.map((p) => "- " + p).join("\n"))].filter(Boolean).join("\n\n");
  }
  // Progress text changes often; only the status line is touched, unless the Summary tab needs a rebuild.
  function busy(msg) {
    S.sumBusy = msg;
    const node = root && S.tab === "sum" && root.querySelector(".busy .msg");
    if (node) node.textContent = msg; else if (S.tab === "sum") render();
  }
  async function keepSummary(sm) {
    S.summary = sm; sums.set(S.vid, sm);
    if (S.saved) await YW.store.update("transcripts", (all) => { if (all && all[S.vid]) all[S.vid].summary = sm; return all; });
  }
  const bullets = (md) => String(md || "").split("\n").map((l) => l.replace(/^\s*(?:[*\-•]|\d+\.)\s+/, "").replace(/\*\*/g, "").trim()).filter(Boolean);

  // Chrome's built-in Summarizer (Gemini Nano). Long transcripts go in parts that fit its window,
  // and each part becomes a timestamped section the person can jump to.
  async function summarizeLocal() {
    if (S.sumBusy || !S.segs || !S.segs.length || !nanoOn) return;
    S.sumErr = "";
    if (!("Summarizer" in self)) { S.sumErr = "This Chrome has no on-device AI. Try Ask YouTube."; return render(); }
    const vid = S.vid, segs = S.segs, title = S.title, channel = S.channel;
    S.sumBusy = "Starting on-device AI…"; render();
    // Shares one queue with on-device questions so two model jobs never fight for the GPU.
    return localQueue(async () => {
      const signal = (aborter = aborter || new AbortController()).signal;
      let points, gist, ui = null;
      const tm = YW.ai && YW.ai.timer ? YW.ai.timer("summary", segs.reduce((n, x) => n + x[1].length + 1, 0)) : null;
      try {
        const avail = await Summarizer.availability();
        S.nano = avail;
        if (avail === "unavailable") throw new Error("On-device AI isn't supported on this computer.");
        // A download only starts from the "Download on-device AI" button, which is the person saying yes.
        ui = YW.ai && YW.ai.loading ? YW.ai.loading("summary") : null;
        const monitor = (m) => m.addEventListener("downloadprogress", (e) => {
          if (ui) ui.progress(e.loaded);
          if (avail !== "available") busy(`Downloading on-device AI… ${Math.round(e.loaded * 100)}%`);
        });
        const ctx = `Transcript of the YouTube video "${title}"${channel ? ` by ${channel}` : ""}.`;
        const made = Summarizer.create({ type: "key-points", format: "markdown", length: "short", outputLanguage: "en", sharedContext: ctx, monitor, signal });
        points = await (ui ? YW.ai.track(made, "summary", ui) : made);
        const budget = Math.max(2000, Math.floor((points.inputQuota || 4000) * 2.6)); // characters per part, under the token quota
        // At most MAX_PARTS calls. A longer video gets evenly spaced lines from each window, so a 2-hour talk
        // costs about the same as a 25-minute one.
        const MAX_PARTS = 12;
        const total = segs.reduce((n, x) => n + x[1].length + 1, 0);
        const count = Math.min(MAX_PARTS, Math.max(1, Math.ceil(total / budget)));
        const per = Math.ceil(segs.length / count);
        const parts = [];
        for (let i = 0; i < segs.length; i += per) {
          const win = segs.slice(i, i + per);
          const len = win.reduce((n, x) => n + x[1].length + 1, 0);
          const step = len > budget ? len / budget : 1;
          let text = "";
          for (let k = 0; k < win.length && text.length < budget; k += step) text += win[Math.floor(k)][1] + " ";
          parts.push({ t: win[0][0], text: text.slice(0, budget) });
        }
        const sections = [];
        for (let i = 0; i < parts.length; i++) {
          if (S.vid !== vid) return;
          busy(parts.length > 1 ? `Reading part ${i + 1} of ${parts.length}…` : "Reading the transcript…");
          let out;
          const opts = { context: `Part ${i + 1} of ${parts.length}, from ${fmt(parts[i].t)}.`, signal };
          try { out = await points.summarize(parts[i].text, opts); }
          catch (e) {
            if (e.name !== "QuotaExceededError") throw e;
            out = await points.summarize(parts[i].text.slice(0, Math.floor(parts[i].text.length / 2)), opts);
          }
          sections.push({ t: parts[i].t, points: bullets(out).slice(0, 4) });
          if (S.vid !== vid) return;
          // Each section shows as soon as it's ready.
          S.summary = parts.length === 1
            ? { src: "nano", partial: true, tldr: "", sections: [], points: sections[0].points }
            : { src: "nano", partial: true, tldr: "", sections: sections.slice(), points: [] };
          if (S.tab === "sum") render();
        }
        if (parts.length === 1) {
          if (tm) tm.done();
          await keepSummary({ src: "nano", at: Date.now(), tldr: "", sections: [], points: sections[0].points });
          return;
        }
        // Long video: one short gist on top of the timestamped sections.
        busy("Writing the gist…");
        gist = await Summarizer.create({ type: "tldr", format: "plain-text", length: "medium", outputLanguage: "en", sharedContext: ctx, signal });
        let joined = sections.map((x) => x.points.join(" ")).join("\n");
        if (joined.length > budget) joined = joined.slice(0, budget);
        const tldr = String(await gist.summarize(joined, { signal })).trim();
        if (S.vid !== vid) return;
        if (tm) tm.done();
        await keepSummary({ src: "nano", at: Date.now(), tldr, sections, points: [] });
      } catch (e) {
        if (e && e.name === "AbortError") return;
        const m = String(e && e.message || e);
        if (S.vid === vid) S.sumErr = /language|NotSupported/i.test(m + (e && e.name))
          ? "On-device AI can't read this language yet (it knows English, Spanish, Japanese, German and French). Try Ask YouTube."
          : m;
      } finally {
        try { points && points.destroy(); gist && gist.destroy(); } catch (e) {}
        if (ui) ui.end(false);
        if (tm) tm.drop();
        if (S.vid === vid) { S.sumBusy = ""; render(); }
      }
    });
  }

  // Whether Chrome's on-device model is ready ("available"), needs a download, or can't run here. Checked once.
  function checkNano() {
    if (S.nano !== undefined || !("Summarizer" in self)) { if (!("Summarizer" in self)) S.nano = "unavailable"; return; }
    S.nano = null;
    Summarizer.availability().then((a) => { S.nano = a; if (S.open && S.tab === "sum" && !S.summary) render(); }).catch(() => { S.nano = "unavailable"; });
  }

  // Same check for the Prompt API (questions on this device).
  function checkLm() {
    if (S.lm !== undefined) return;
    if (!("LanguageModel" in self)) { S.lm = "unavailable"; return; }
    S.lm = null;
    LanguageModel.availability().then((a) => { S.lm = a; if (S.open && S.tab === "qa") render(); }).catch(() => { S.lm = "unavailable"; });
  }

  // YouTube's own Gemini "Ask" panel. Runs only from a click, never in the background.
  const askPanel = () => document.querySelector('ytd-engagement-panel-section-list-renderer[target-id="PAyouchat"]');
  const askButton = () => [...document.querySelectorAll("ytd-watch-flexy button, ytd-watch-metadata button")]
    .find((b) => /^ask$/i.test((b.getAttribute("aria-label") || b.textContent || "").trim()));
  function canAsk() { return !(globalThis.YW_BUILD && YW_BUILD.cut && YW_BUILD.cut.askYouTube) && !!(askPanel() && askButton()); }

  // One conversation with YouTube's Ask at a time. submit(panel) does the asking; the answer is the next new reply.
  let askLock = Promise.resolve();
  const NOT_CHIPS = /^(close|send|copy|more actions|thumbs up|thumbs down|copy transcript)$/i;
  function readChips(panel) {
    return [...panel.querySelectorAll("button")].filter((b) => !b.getAttribute("aria-label") && b.textContent.trim() && !NOT_CHIPS.test(b.textContent.trim()))
      .map((b) => b.textContent.trim()).filter((t, i, a) => a.indexOf(t) === i).slice(-4);
  }
  function askRun(submit, onText) {
    const run = askLock.then(async () => {
      const btn = askButton();
      if (!btn || !askPanel()) throw new Error("YouTube's Ask isn't offered on this video.");
      pageCss();
      document.documentElement.classList.add("yw-ask-busy");
      try {
        let panel = askPanel();
        if (panel.getAttribute("visibility") !== "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED") btn.click();
        for (let i = 0; i < 40; i++) {
          await sleep(200);
          panel = askPanel();
          if (panel && panel.querySelector("yt-chat-input-view-model textarea, you-chat-item-view-model")) break;
        }
        if (!submit) { await sleep(300); return { text: "", chips: readChips(panel) }; }
        const before = panel.querySelectorAll("markdown-div").length;
        await submit(panel);
        let last = "", still = 0;
        for (let i = 0; i < 240; i++) { // up to 60 s
          await sleep(250);
          const all = panel.querySelectorAll("markdown-div");
          const md = all.length > before ? all[all.length - 1] : null;
          const t = md ? md.innerText.trim() : "";
          if (t && t === last) { if (++still >= 10 && t.length > 20) break; } else still = 0;
          if (t && t !== last && onText) onText(t);
          last = t;
        }
        if (!last) throw new Error("YouTube's Ask didn't answer. Try again in a moment.");
        return { text: last, chips: readChips(panel) };
      } finally {
        askPanel()?.querySelector('#visibility-button button, button[aria-label*="Close" i]')?.click();
        document.documentElement.classList.remove("yw-ask-busy");
      }
    });
    askLock = run.catch(() => {});
    return run;
  }
  // Types into YouTube's own question box and sends it. execCommand("insertText") makes the same trusted input
  // events a keyboard would, which is what enables YouTube's Send button. It needs this tab in front, which it is
  // when the person just pressed Send in the drawer.
  async function typeQuestion(panel, q) {
    const ta = panel.querySelector("yt-chat-input-view-model textarea, textarea");
    if (!ta) { askReport(panel, "no question box"); throw new Error("YouTube's question box isn't there."); }
    const back = document.activeElement;
    // YouTube's Send button. Its markup changes; the label is the stable part.
    const sendBtn = () => {
      const box = ta.closest("yt-chat-input-view-model, form") || panel;
      const all = [...box.querySelectorAll("button"), ...panel.querySelectorAll('button[aria-label*="send" i], button[aria-label*="submit" i]')];
      return all.find((b) => /send|submit/i.test(b.getAttribute("aria-label") || b.title || "")) || null;
    };
    ta.focus();
    ta.select();
    let typed = false;
    try { typed = document.execCommand("insertText", false, q) && ta.value === q; } catch (e) {}
    if (!typed) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, q);
      ta.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: q }));
    }
    for (let i = 0; i < 20 && sendBtn() && sendBtn().disabled; i++) await sleep(100);
    const send = sendBtn();
    if (send && !send.disabled) send.click();
    else {
      // Enter in the box, the way a person sends. Never form.requestSubmit(): YouTube doesn't handle the form's
      // submit event, so the browser does a native GET to "/watch?" with no video, and YouTube lands on Home.
      const key = (type) => new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, composed: true, cancelable: true });
      ta.dispatchEvent(key("keydown")); ta.dispatchEvent(key("keypress")); ta.dispatchEvent(key("keyup"));
      await sleep(300);
      if (ta.value.trim() === q) { askReport(panel, send ? "send disabled" : "no send button"); throw new Error("YouTube didn't accept the question."); }
    }
    ta.blur();
    try { back && back.focus && back.focus({ preventScroll: true }); } catch (e) {}
  }
  // What YouTube's Ask input looked like when sending failed, so the next fix starts from the real markup.
  function askReport(panel, ctx) {
    try {
      const box = panel.querySelector("yt-chat-input-view-model") || panel;
      const btns = [...box.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.textContent.trim() || "?").slice(0, 30) + (b.disabled ? "(off)" : "")).join(", ");
      const err = new Error(`Ask ${ctx}. Input: <${box.tagName.toLowerCase()}> form=${!!box.querySelector("form")} buttons=[${btns}]`);
      YW.err && YW.err.report(err, { src: "ask", ctx });
    } catch (e) {}
  }
  // A native submit of YouTube's Ask form navigates the tab to "/watch?" (no video), which YouTube sends to Home.
  // YouTube sends questions with its own script, so the browser's default submit is never wanted there.
  document.addEventListener("submit", (e) => {
    const f = e.target;
    if (f && f.closest && f.closest('ytd-engagement-panel-section-list-renderer[target-id="PAyouchat"], yt-chat-input-view-model')) {
      e.preventDefault();
    }
  }, true);

  async function askYouTube() {
    if (S.sumBusy) return;
    const vid = S.vid;
    S.sumErr = "";
    busy("Asking YouTube…");
    try {
      const r = await askRun(async (panel) => {
        const chip = [...panel.querySelectorAll("button")].find((b) => /summar/i.test(b.textContent));
        if (chip) chip.click(); else await typeQuestion(panel, "Summarise the video");
      }, () => S.sumBusy !== "YouTube is writing…" && busy("YouTube is writing…"));
      if (S.vid === vid) { if (r.chips.length) S.chips = r.chips; await keepSummary({ src: "ask", at: Date.now(), text: r.text }); }
    } catch (e) {
      if (S.vid === vid) S.sumErr = e.message || String(e);
    } finally {
      if (S.vid === vid) { S.sumBusy = ""; render(); }
    }
  }

  // ---------- save to notes ----------
  // Notes are { t, text } rows in the watch page's notes. AI text keeps its inline times, and each saved row
  // starts at the first time it mentions, so the note seeks to the right moment.
  const TIME_RE = /(?:^|[^\d:])(\d{1,2}:\d{2}(?::\d{2})?)(?![\d:])/;
  const firstT = (s) => { const m = String(s).match(TIME_RE); return m ? toSec(m[1]) : null; };
  const plainMd = (s) => String(s || "").split("\n").map((l) => l.trim().replace(/^#{1,6}\s+/, "").replace(/^(?:[*\-•]|\d+\.)\s+/, "• ").replace(/\*\*/g, "")).filter(Boolean).join("\n");
  async function addNotes(rows) {
    const vid = S.vid; if (!vid || !rows.length) return 0;
    let added = 0;
    await YW.store.update("notes", (n) => {
      n = n || {};
      const cur = n[vid] || { title: S.title, channel: S.channel, items: [] };
      cur.title = S.title || cur.title; cur.channel = S.channel || cur.channel; cur.updated = Date.now();
      for (const r of rows) if (r.text && !cur.items.some((x) => x.text === r.text)) { cur.items.push({ t: Math.max(0, Math.floor(r.t || 0)), text: r.text, at: Date.now() }); added++; }
      n[vid] = cur;
      return n;
    });
    return added;
  }
  async function noteSummary() {
    const sm = S.summary; if (!sm) return;
    const rows = [];
    if (sm.src === "ask") {
      let cur = null;
      for (const line of plainMd(sm.text).split("\n")) {
        const t = firstT(line);
        if (t !== null || !cur) { cur = { t: t || 0, lines: [] }; rows.push(cur); }
        cur.lines.push(line);
      }
      rows.forEach((r) => (r.text = r.lines.join("\n")));
    } else {
      const head = [sm.tldr, ...(sm.points || []).map((p) => "• " + p)].filter(Boolean).join("\n");
      if (head) rows.push({ t: 0, text: head });
      for (const x of sm.sections || []) rows.push({ t: x.t, text: x.points.map((p) => "• " + p).join("\n") });
    }
    if (rows[0]) rows[0].text = "Summary\n" + rows[0].text;
    const n = await addNotes(rows);
    (S.noted ||= new Set()).add("sum"); render();
    toast(n ? `Saved ${n} note${n === 1 ? "" : "s"}` : "Already in notes");
  }
  async function noteAnswer(i) {
    const it = (S.qa || [])[i]; if (!it) return;
    const t = firstT(it.a), v = video();
    const n = await addNotes([{ t: t !== null ? t : (v ? v.currentTime : 0), text: `Q: ${it.q}\n${plainMd(it.a)}` }]);
    (S.noted ||= new Set()).add("qa" + it.at); render(); qaScroll();
    toast(n ? "Saved to notes" : "Already in notes");
  }

  // ---------- questions (YouTube's Ask only) ----------
  const QA_KEY = "askHistory"; // { [videoId]: { title, items: [{ q, a, at }] } }
  async function loadQa(vid) {
    const all = (await chrome.storage.local.get(QA_KEY))[QA_KEY] || {};
    if (S.vid === vid) { S.qa = (all[vid] && all[vid].items) || []; S.qaLoaded = vid; if (S.open && S.tab === "qa") render(); }
  }
  async function keepQa(vid, title, item) {
    await YW.store.update(QA_KEY, (all) => {
      all = all || {};
      const cur = all[vid] || { title, items: [] };
      cur.title = title || cur.title; cur.items = [...cur.items, item].slice(-200); cur.updated = item.at;
      // Channel details for the Dashboard's Chats list (askchats.js reads the same key).
      if (S.vid === vid) {
        if (S.channel) cur.channel = S.channel;
        const a = document.querySelector("ytd-watch-metadata #owner #channel-name a, ytd-video-owner-renderer #channel-name a");
        const h = a && a.getAttribute("href"); if (h) cur.chHref = h;
      }
      all[vid] = cur;
      return all;
    });
  }
  // chip: the text of one of YouTube's suggestion buttons, which is clicked as-is.
  async function askQuestion(q, chip = false) {
    q = String(q || "").trim();
    if (!q || S.qaBusy) return;
    const vid = S.vid, title = S.title;
    const local = !canAsk();
    if (local && (!nanoOn || !S.lmOk)) { S.tab = "qa"; S.qaDraft = q; return render(); } // the model loads only after its own button
    // YouTube has no Ask here: ask before the on-device model loads (skipped while it's already loaded for this video).
    if (local && S.lm === "available" && !(lmBase && lmBase.vid === vid) && YW.ai && YW.ai.consent && !(await YW.ai.consent({ label: "ask", noYT: true }))) { S.qaDraft = q; return render(); }
    if (S.qaBusy || S.vid !== vid) return;
    S.qaErr = ""; S.qaDraft = ""; S.qaPending = q; S.qaBusy = local ? "Thinking on this device…" : "Asking YouTube…";
    render(); qaScroll();
    if (local) return askLocal(q, vid, title);
    try {
      const r = await askRun(async (panel) => {
        const b = chip && [...panel.querySelectorAll("button")].reverse().find((x) => x.textContent.trim() === q);
        if (b) b.click(); else await typeQuestion(panel, q);
      }, (t) => {
        if (S.vid !== vid) return;
        S.qaBusy = "YouTube is writing…";
        const live = root && root.querySelector(".qa-live");
        if (live) { live.innerHTML = askHtml(t); qaScroll(); }
      });
      const item = { q, a: r.text, at: Date.now() };
      await keepQa(vid, title, item);
      if (S.vid === vid) { S.qa = [...(S.qa || []), item]; if (r.chips.length) S.chips = r.chips; }
    } catch (e) {
      if (S.vid === vid) { S.qaErr = e.message || String(e); S.qaDraft = q; }
    } finally {
      if (S.vid === vid) { S.qaBusy = ""; S.qaPending = ""; render(); qaScroll(); }
    }
  }
  // ---------- questions on this device (Prompt API) ----------
  const STOP = new Set("a an and are as at be but by can do does for from how i in is it its me of on or so that the this to was what when where which who why will with you your about video".split(" "));
  const words = (t) => String(t).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  // Nano's window is small, so only the transcript passages that share the most words with the question go in.
  function passages(q, budget) {
    const blocks = [];
    let cur = null;
    for (const [t, s] of S.segs) {
      if (!cur || t - cur.t >= 45) { cur = { t, text: "" }; blocks.push(cur); }
      cur.text += s + " ";
    }
    const all = blocks.reduce((n, b) => n + b.text.length + 10, 0);
    let pick = blocks;
    if (all > budget) {
      const qs = new Set(words(q).filter((w) => !STOP.has(w) && w.length > 1));
      const df = new Map();
      blocks.forEach((b) => new Set(words(b.text)).forEach((w) => df.set(w, (df.get(w) || 0) + 1)));
      const score = (b) => words(b.text).reduce((n, w) => n + (qs.has(w) ? Math.log(1 + blocks.length / (df.get(w) || 1)) : 0), 0);
      const ranked = blocks.map((b, i) => ({ b, i, sc: score(b) })).sort((x, y) => y.sc - x.sc);
      pick = []; let used = 0;
      // Always keep the opening, which usually says what the video is about.
      for (const r of [{ b: blocks[0], i: 0 }, ...ranked]) {
        if (pick.includes(r.b) || used + r.b.text.length + 10 > budget) continue;
        pick.push(r.b); used += r.b.text.length + 10;
      }
      pick.sort((x, y) => x.t - y.t);
    }
    return pick.map((b) => `[${fmt(b.t)}] ${b.text.trim()}`).join("\n");
  }

  // One base session per video holds the instructions; each question runs on a clone of it, so the model is
  // loaded once and questions don't leak into each other. Destroyed when the video changes.
  let lmBase = null; // { vid, p: Promise<session> }
  const LM_SYSTEM = (title) =>
    `You answer questions about the YouTube video "${title}" using only the transcript passages the user gives you. ` +
    "Each passage starts with its time in [m:ss]. Answer in at most 4 short sentences or bullets, plain text, no headings. " +
    "After each claim, put the time it comes from in parentheses, like (4:07). If the passages don't cover the question, say the video doesn't seem to cover it.";
  function baseSession(vid, title, monitor) {
    clearTimeout(idleT);
    if (lmBase && lmBase.vid === vid) return lmBase.p;
    dropBase();
    const p = LanguageModel.create({ initialPrompts: [{ role: "system", content: LM_SYSTEM(title) }], monitor });
    lmBase = { vid, p };
    p.catch(() => { if (lmBase && lmBase.p === p) lmBase = null; });
    return p;
  }
  function dropBase() {
    if (!lmBase) return;
    lmBase.p.then((x) => { try { x.destroy(); } catch (e) {} }).catch(() => {});
    lmBase = null;
  }
  // The model leaves memory a minute after the last answer, or when the drawer closes.
  let idleT = 0;
  function releaseSoon(ms = 60000) { clearTimeout(idleT); idleT = setTimeout(dropBase, ms); }

  // Settings > Transcript & AI can turn on-device AI off for computers with little memory.
  let nanoOn = false; // one switch for all on-device AI: Settings > Transcript & AI > Enable AI features (ai.js)
  const readNano = (st) => { nanoOn = !!(st && st.ai === true); };
  try { YW.store.get("settings").then(readNano).catch(() => {}); } catch (e) {}
  chrome.storage.onChanged.addListener((ch) => {
    if (!ch.settings) return;
    readNano(ch.settings.newValue);
    if (!nanoOn) { if (aborter) { aborter.abort(); aborter = null; } dropBase(); }
    if (S.open) { if (!nanoOn && S.tab === "qa" && !canAsk()) S.tab = "text"; render(); }
  });

  // Everything on-device runs one at a time: the model is one shared engine.
  let localLock = Promise.resolve();
  // Shares ai.js's queue, so only one on-device job runs at a time across Ask, summaries, clickbait check and quiz.
  const localQueue = (fn) => { if (YW.ai) return YW.ai.queue(fn); const r = localLock.then(fn, fn); localLock = r.catch(() => {}); return r; };
  let aborter = null; // cancels on-device work when the video changes

  async function askLocal(q, vid, title) {
    let clone, tm = null;
    try {
      if (!S.segs || !S.segs.length) throw new Error("Questions on this device need the transcript, and this video doesn't have one.");
      if (!("LanguageModel" in self)) throw new Error("This Chrome can't run on-device AI.");
      await localQueue(async () => {
        if (S.vid !== vid) return;
        const avail = await LanguageModel.availability();
        S.lm = avail;
        if (avail === "unavailable") throw new Error("This computer can't run on-device AI.");
        const live = (msg) => { const n = root && root.querySelector(".qa-live .msg"); if (n) n.textContent = msg; };
        if (avail !== "available") live("Downloading on-device AI…");
        tm = YW.ai && YW.ai.timer ? YW.ai.timer("ask") : null;
        const ui = YW.ai && YW.ai.loading && !(lmBase && lmBase.vid === vid) ? YW.ai.loading("ask") : null;
        const bp = baseSession(vid, title, (m) => m.addEventListener("downloadprogress", (e) => {
          if (ui) ui.progress(e.loaded);
          if (avail !== "available") live(`Downloading on-device AI… ${Math.round(e.loaded * 100)}%`);
        }));
        const base = await (ui ? YW.ai.track(bp, "ask", ui) : bp);
        const signal = (aborter = aborter || new AbortController()).signal;
        clone = await base.clone({ signal });
        // Fewer, shorter passages make the first words come sooner. Room is kept for the answer.
        const win = clone.contextWindow || clone.inputQuota || 4096;
        let budget = Math.max(1500, Math.min(4500, Math.floor((win - (clone.contextUsage || clone.inputUsage || 300) - 500) * 2.6)));
        let text = "";
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            text = "";
            const prompt = `Transcript passages:\n${passages(q, budget)}\n\nQuestion: ${q}`;
            let frame = 0;
            for await (const chunk of clone.promptStreaming(prompt, { signal })) {
              // Chrome streams new pieces; older builds sent the whole text so far.
              text = chunk.startsWith(text) && text ? chunk : text + chunk;
              if (S.vid !== vid) return;
              if (!frame) frame = requestAnimationFrame(() => {
                frame = 0;
                const el = root && root.querySelector(".qa-live");
                if (el) { el.innerHTML = askHtml(text); qaScroll(); }
              });
            }
            break;
          } catch (e) {
            if (e.name === "QuotaExceededError" && attempt === 0) { budget = Math.floor(budget / 2); continue; }
            throw e;
          }
        }
        text = text.trim();
        if (!text) throw new Error("On-device AI gave no answer. Try rephrasing.");
        if (tm) { tm.done(); tm = null; }
        const item = { q, a: text, at: Date.now(), src: "device" };
        await keepQa(vid, title, item);
        if (S.vid === vid) S.qa = [...(S.qa || []), item];
      });
    } catch (e) {
      if (S.vid === vid && e.name !== "AbortError") { S.qaErr = e.message || String(e); S.qaDraft = q; }
    } finally {
      if (tm) tm.drop();
      try { clone && clone.destroy(); } catch (e) {}
      releaseSoon(S.open ? 60000 : 0);
      if (S.vid === vid) { S.qaBusy = ""; S.qaPending = ""; render(); qaScroll(); }
    }
  }

  async function peekChips() {
    if (S.chips && S.chips.length) return;
    const vid = S.vid;
    try { const r = await askRun(null); if (S.vid === vid && r.chips.length) { S.chips = r.chips; if (S.tab === "qa" && !S.qaBusy) render(); } } catch (e) {}
  }
  function qaScroll() { const l = root && root.querySelector(".qlist"); if (l) l.scrollTop = l.scrollHeight; }

  // Ask answers are light markdown with times like "(0:42-1:10, 4:07-4:41)". Every time becomes a jump chip.
  function askHtml(text) {
    const T = "\\d{1,2}:\\d{2}(?::\\d{2})?";
    const re = new RegExp(`(^|[^\\d:])(${T})(?:\\s*[-–]\\s*(${T}))?(?![\\d:])`, "g");
    const chips = (s) => s.replace(re, (m, pre, a, b) => `${pre}<span class="tc" role="button" tabindex="0" data-t="${toSec(a)}">${a}${b ? "–" + b : ""}</span>`);
    const lab = (s) => s.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/^([^:<]{2,40}?)(\s\(|:\s)/, "<b>$1</b>$2");
    let html = "", inList = false;
    for (const raw of String(text).split("\n")) {
      const l = raw.trim().replace(/^#{1,6}\s+/, "");
      if (!l) { if (inList) { html += "</ul>"; inList = false; } continue; }
      const li = l.match(/^(?:[*\-•]|\d+\.)\s+(.*)/);
      if (li) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${chips(lab(esc(li[1])))}</li>`; }
      else { if (inList) { html += "</ul>"; inList = false; } html += `<p>${chips(lab(esc(l)))}</p>`; }
    }
    return html + (inList ? "</ul>" : "");
  }

  // ---------- drawer ----------
  const CSS = `
    :host { all: initial; }
    .tx { --text: #F5F5F7; --dim: rgba(245,245,247,.66); --faint: rgba(245,245,247,.5); --warn: #E8A87C;
      position: fixed; top: var(--yw-dk-t, 76px); right: var(--yw-dk-r, 24px); bottom: var(--yw-dk-b, 24px); width: var(--yw-dk-w, 400px); max-width: calc(100vw - 32px); box-sizing: border-box; z-index: 2023; display: flex; flex-direction: column;
      border-radius: 28px; background: linear-gradient(180deg, rgba(40,38,36,.58), rgba(22,21,20,.68)); backdrop-filter: blur(60px) saturate(180%); -webkit-backdrop-filter: blur(60px) saturate(180%);
      border: 1px solid rgba(255,255,255,.16); box-shadow: 0 30px 80px rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.14);
      font-family: "YW Geist", -apple-system, system-ui, sans-serif; color: var(--text); -webkit-font-smoothing: antialiased;
      transform: translateX(calc(100% + 48px)); opacity: 0; pointer-events: none; transition: transform .38s cubic-bezier(.22,.9,.24,1), opacity .25s; }
    .tx.open { transform: none; opacity: 1; pointer-events: auto; }
    .xtop { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 16px 16px 0 18px; }
    .segs { display: inline-flex; padding: 3px; border-radius: 999px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.1); }
    .segs button { height: 32px; padding: 0 14px; border-radius: 999px; font: 500 13.5px "YW Geist", system-ui; color: var(--dim); }
    .segs button.on { background: rgba(255,255,255,.92); color: #0A0A0B; font-weight: 600; }
    .x { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; color: var(--dim); }
    .x:hover { background: rgba(255,255,255,.1); color: #fff; }
    .tools { display: flex; gap: 8px; padding: 14px 16px 0 18px; }
    .find { flex: 1; display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px; border-radius: 999px; color: var(--faint);
      background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); }
    .find:focus-within { border-color: rgba(255,255,255,.35); color: var(--dim); }
    .find input { flex: 1; min-width: 0; background: none; border: 0; outline: 0; font: 400 14px "YW Geist", system-ui; color: var(--text); }
    .find input::placeholder { color: var(--faint); }
    .find .n { font-size: 12px; font-variant-numeric: tabular-nums; }
    .ib { width: 40px; height: 40px; flex: none; border-radius: 50%; display: grid; place-items: center; color: #fff;
      background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.16); transition: background .15s; }
    .ib:hover { background: rgba(255,255,255,.2); }
    .ib.on { background: rgba(255,255,255,.24); border-color: rgba(255,255,255,.4); }
    .xmeta { padding: 10px 18px 8px; font-size: 12px; color: var(--faint); font-variant-numeric: tabular-nums; border-bottom: 1px solid rgba(255,255,255,.07); }
    .list { flex: 1; overflow-y: auto; padding: 8px 8px 24px 10px; scrollbar-width: thin; position: relative; }
    .ln { display: grid; grid-template-columns: 52px 1fr; gap: 8px; padding: 7px 10px; border-radius: 12px; font-size: 14.5px; line-height: 1.5;
      color: rgba(245,245,247,.62); cursor: pointer; transition: background .12s, color .12s; }
    .ln:hover { background: rgba(255,255,255,.05); color: rgba(245,245,247,.9); }
    .ln .t { color: var(--faint); font-size: 12.5px; padding-top: 2px; font-variant-numeric: tabular-nums; }
    .ln.on { color: #fff; background: rgba(255,255,255,.1); }
    .ln.on .t { color: #FF6B81; }
    mark { background: rgba(255,214,102,.28); color: #fff; border-radius: 3px; padding: 0 1px; }
    .nowslot { position: relative; height: 0; }
    .now { position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 2; height: 36px; padding: 0 16px; border-radius: 999px;
      display: inline-flex; align-items: center; gap: 6px; font: 600 13px "YW Geist", system-ui; color: #fff; background: rgba(40,38,36,.82);
      border: 1px solid rgba(255,255,255,.22); backdrop-filter: blur(24px); -webkit-backdrop-filter: blur(24px); box-shadow: 0 10px 30px rgba(0,0,0,.4); }
    .xempty { padding: 28px 18px; color: var(--dim); font-size: 14.5px; line-height: 1.5; }
    .xempty b { display: block; color: var(--text); font-size: 17px; font-weight: 600; letter-spacing: -.2px; margin-bottom: 6px; }
    .skel { margin: 14px 18px; display: flex; flex-direction: column; gap: 12px; }
    .skel i { display: block; height: 12px; border-radius: 6px; background: linear-gradient(90deg, rgba(255,255,255,.06), rgba(255,255,255,.14), rgba(255,255,255,.06));
      background-size: 200% 100%; animation: sh 1.4s linear infinite; }
    @keyframes sh { to { background-position: -200% 0; } }
    .sum { flex: 1; overflow-y: auto; padding: 18px 20px 24px; scrollbar-width: thin; display: flex; flex-direction: column; gap: 16px; }
    .sum h3 { font-size: 21px; font-weight: 600; letter-spacing: -.4px; line-height: 1.25; margin: 0; }
    .sum .lead { font-size: 14.5px; line-height: 1.55; color: var(--dim); margin: 0; }
    .xrow { display: flex; gap: 10px; flex-wrap: wrap; }
    .pw { height: 40px; padding: 0 18px 0 15px; border-radius: 999px; display: inline-flex; align-items: center; gap: 8px; color: #fff; font: 600 14px "YW Geist", system-ui;
      background: linear-gradient(180deg, rgba(255,255,255,.22), rgba(255,255,255,.1)); border: 1px solid rgba(255,255,255,.26);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.35), 0 8px 24px rgba(0,0,0,.25); backdrop-filter: blur(20px) saturate(170%); -webkit-backdrop-filter: blur(20px) saturate(170%); transition: background .15s, transform .15s; }
    .pw:hover { background: linear-gradient(180deg, rgba(255,255,255,.3), rgba(255,255,255,.16)); transform: translateY(-1px); }
    .sum.empty { justify-content: center; align-items: center; text-align: center; }
    .sum.empty .xrow { justify-content: center; }
    .pg { width: auto; flex: none; height: 38px; padding: 0 15px; border-radius: 999px; display: inline-flex; align-items: center; gap: 7px; font: 500 13.5px "YW Geist", system-ui; color: #fff;
      background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.24); box-shadow: inset 0 1px 0 rgba(255,255,255,.22);
      backdrop-filter: blur(20px) saturate(160%); -webkit-backdrop-filter: blur(20px) saturate(160%); }
    .pg:hover { background: rgba(255,255,255,.26); }
    .pg.done { color: #46D369; border-color: rgba(70,211,105,.45); }
    .pw { width: auto; flex: none; }
    .qlist { flex: 1; overflow-y: auto; padding: 16px 18px 12px; scrollbar-width: thin; display: flex; flex-direction: column; gap: 10px; }
    .q { align-self: flex-end; max-width: 85%; padding: 9px 14px; border-radius: 18px 18px 6px 18px; font-size: 14.5px; line-height: 1.45;
      background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.16); color: #fff; }
    .a { padding: 2px 2px 10px; border-bottom: 1px solid rgba(255,255,255,.07); }
    .qchips { display: flex; gap: 6px; flex-wrap: wrap; padding: 2px 0 6px; }
    .asave { align-self: flex-start; height: 28px; padding: 0 11px; border-radius: 999px; display: inline-flex; align-items: center; gap: 6px; font: 500 12.5px "YW Geist", system-ui; color: var(--dim);
      background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.12); }
    .asave:hover { background: rgba(255,255,255,.16); color: #fff; }
    .asave.done { color: #46D369; border-color: rgba(70,211,105,.4); }
    .qchip { height: 32px; padding: 0 12px; border-radius: 999px; font: 500 13px "YW Geist", system-ui; color: rgba(245,245,247,.86);
      background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.14); white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
    .qchip:hover { background: rgba(255,255,255,.16); color: #fff; }
    .qin { display: flex; align-items: flex-end; gap: 8px; margin: 0 14px 14px; padding: 6px 6px 6px 14px; border-radius: 22px;
      background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.14); }
    .qin:focus-within { border-color: rgba(255,255,255,.35); }
    .qin textarea { flex: 1; min-width: 0; resize: none; max-height: 120px; padding: 7px 0; background: none; border: 0; outline: 0;
      font: 400 14.5px/1.4 "YW Geist", system-ui; color: var(--text); field-sizing: content; }
    .qin textarea::placeholder { color: var(--faint); }
    .send { width: 34px; height: 34px; flex: none; border-radius: 50%; display: grid; place-items: center; background: #fff; color: #0A0A0B; }
    .send[disabled], .qin textarea[disabled] { opacity: .45; pointer-events: none; }
    .pw[disabled], .pg[disabled] { opacity: .45; pointer-events: none; }
    .src { font-size: 11.5px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: var(--faint); }
    .gist { font-size: 17px; line-height: 1.5; letter-spacing: -.15px; color: #fff; margin: 0; }
    .xsec { display: grid; grid-template-columns: 52px 1fr; gap: 8px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,.07); }
    .xsec ul, .ans ul { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 6px; font-size: 14.5px; line-height: 1.5; color: rgba(245,245,247,.82); }
    .tc { cursor: pointer; color: #FF6B81; font-size: 12.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .tc:hover, .tc:focus-visible { text-decoration: underline; outline: none; }
    .ln:focus-visible { outline: 2px solid rgba(255,255,255,.6); outline-offset: -2px; }
    .xsec .tc { padding-top: 3px; }
    .ans { font-size: 14.5px; line-height: 1.55; color: rgba(245,245,247,.86); display: flex; flex-direction: column; gap: 10px; }
    .ans p { margin: 0; } .ans b { color: #fff; font-weight: 600; }
    .busy { display: flex; align-items: center; gap: 10px; font-size: 14px; color: var(--dim); }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #fff; animation: pulse 1.1s ease-in-out infinite; }
    @keyframes pulse { 50% { opacity: .25; transform: scale(.7); } }
    .xerr { font-size: 13.5px; color: var(--warn); line-height: 1.45; }
    .fine { font-size: 12px; color: var(--faint); line-height: 1.45; }
    .menu { position: absolute; top: 112px; right: 16px; z-index: 3; min-width: 230px; padding: 6px; border-radius: 18px; background: rgba(30,28,26,.94);
      border: 1px solid rgba(255,255,255,.18); box-shadow: 0 20px 60px rgba(0,0,0,.5); display: flex; flex-direction: column; }
    .menu button { height: 38px; padding: 0 12px; border-radius: 11px; text-align: left; font: 400 14px "YW Geist", system-ui; color: var(--text); display: flex; align-items: center; gap: 10px; }
    .menu button:hover { background: rgba(255,255,255,.1); }
    .xtoast { position: absolute; left: 50%; bottom: 66px; transform: translateX(-50%); padding: 8px 14px; border-radius: 999px; font-size: 13px; white-space: nowrap;
      background: rgba(255,255,255,.92); color: #0A0A0B; font-weight: 600; animation: up .25s ease-out; }
    @keyframes up { from { opacity: 0; transform: translate(-50%, 8px); } }
    button { all: unset; cursor: pointer; box-sizing: border-box; }
    button:focus-visible { outline: 2px solid rgba(255,255,255,.7); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) { .tx { transition: opacity .2s; } .skel i, .dot { animation: none; } }
  `;
  let host = null, root = null, menuOpen = false, toastTimer = 0, userScrollAt = 0, progScrollAt = 0;

  function mount() {
    if (host && host.isConnected) return;
    ui && ui.injectFonts && ui.injectFonts();
    host = document.createElement("div");
    host.id = "yw-transcript";
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="tx" role="complementary" aria-label="Transcript"></div>`;
    if (ui && ui.styleInto) ui.styleInto(root, CSS); else { const st = document.createElement("style"); st.textContent = CSS; root.prepend(st); }
    if (ui && ui.shieldKeys) ui.shieldKeys(host);
    root.addEventListener("click", onClick);
    let qTimer = 0;
    root.addEventListener("input", (e) => {
      if (e.target.matches(".qin textarea")) { S.qaDraft = e.target.value; return; }
      if (!e.target.matches(".find input")) return;
      S.q = e.target.value;
      clearTimeout(qTimer); qTimer = setTimeout(renderList, 120);
    });
    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (menuOpen) { menuOpen = false; render(); return; }
        if (S.q) { S.q = ""; render(); root.querySelector(".find input")?.focus(); return; }
        return setOpen(false);
      }
      if (e.target.matches && e.target.matches(".qin textarea") && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault(); askQuestion(e.target.value); return;
      }
      const el = e.target.closest && e.target.closest(".ln, .tc");
      if (!el) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.click(); return; }
      if (el.classList.contains("ln") && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const next = e.key === "ArrowDown" ? el.nextElementSibling : el.previousElementSibling;
        if (next && next.classList.contains("ln")) { el.tabIndex = -1; next.tabIndex = 0; next.focus(); }
      }
    });
    document.documentElement.appendChild(host);
  }

  let returnFocus = null;
  // Opening is always a click or a key press, so it may fetch through YouTube's panel.
  function setOpen(open) {
    const was = S.open;
    S.open = open;
    document.documentElement.classList.toggle("yw-txopen", open); // the right column steps aside (early.css)
    if (open) {
      mount();
      if (!was) returnFocus = document.activeElement;
      YW.watch && YW.watch.setNotes && YW.watch.setNotes(false);
      YW.watch && YW.watch.setComments && YW.watch.setComments(false);
      bindVideo();
      const v = vidNow();
      if (v && v !== S.vid) reset(v);
      if (S.vid && (!S.segs || S.err) && S.loadingVid !== S.vid) { S.segs = null; S.err = ""; render(); load(S.vid); }
    }
    menuOpen = false;
    if (!open && was && !S.qaBusy) releaseSoon(0);
    render();
    if (open !== was) { window.dispatchEvent(new Event("resize")); setTimeout(() => window.dispatchEvent(new Event("resize")), 450); } // YouTube re-lays its controls
    // Focus stays on the page so YouTube's player keys keep working while the drawer is open.
    if (open && !was) setTimeout(() => scrollToActive(true), 60);
    if (!open && was && returnFocus && returnFocus.isConnected) { try { returnFocus.focus({ preventScroll: true }); } catch (e) {} returnFocus = null; }
  }

  function reset(v) {
    if (aborter) { aborter.abort(); aborter = null; }
    if (lmBase && lmBase.vid !== v) dropBase();
    Object.assign(S, { vid: v, segs: null, src: "", err: "", q: "", active: -1, saved: false, summary: sums.get(v) || null, sumBusy: "", sumErr: "",
      follow: true, loading: null, loadingVid: null, needsClick: false,
      noted: new Set(), qa: null, qaLoaded: null, lmOk: S.lmOk, qaBusy: "", qaErr: "", qaDraft: "", qaPending: "", chips: [], ...meta() });
  }

  const matches = () => {
    if (!S.segs) return [];
    const q = S.q.trim().toLowerCase();
    return S.segs.map((s, i) => i).filter((i) => !q || S.segs[i][1].toLowerCase().includes(q));
  };
  function hl(s) {
    const q = S.q.trim();
    if (!q) return esc(s);
    const i = s.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return esc(s);
    return esc(s.slice(0, i)) + "<mark>" + esc(s.slice(i, i + q.length)) + "</mark>" + hl(s.slice(i + q.length));
  }

  function render() {
    if (!root) return;
    const box = root.querySelector(".tx");
    box.classList.toggle("open", S.open);
    box.inert = !S.open;
    if (!S.open) return;
    const keep = root.querySelector(".list")?.scrollTop || 0;
    const showAsk = nanoOn || canAsk();
    if (!showAsk && S.tab === "qa") S.tab = "text";
    const tabs = `<div class="xtop"><div class="segs" role="tablist">
        <button role="tab" class="${S.tab === "text" ? "on" : ""}" data-a="tab" data-tab="text">Transcript</button>
        <button role="tab" class="${S.tab === "sum" ? "on" : ""}" data-a="tab" data-tab="sum">Summary</button>
        ${showAsk ? `<button role="tab" class="${S.tab === "qa" ? "on" : ""}" data-a="tab" data-tab="qa">Ask</button>` : ""}</div>
      <button class="x" data-a="close" title="Close (Esc)">${YW.icon("x", 16)}</button></div>`;
    box.innerHTML = tabs + (S.tab === "text" ? textTab() : S.tab === "qa" ? qaTab() : sumTab()) + (menuOpen && !CUT_TX ? menu() : "");
    if (S.tab === "qa") { const ta = root.querySelector(".qin textarea"); if (ta) { ta.value = S.qaDraft || ""; if (YW.ai) YW.ai.attachMic(ta); } }
    if (S.tab === "text") {
      renderList();
      const list = root.querySelector(".list");
      if (list) {
        list.scrollTop = keep;
        // Any scroll the person makes (wheel, keys, scrollbar, touch) stops following the video.
        list.addEventListener("scroll", () => {
          if (Date.now() - progScrollAt < 500) return;
          userScrollAt = Date.now();
          if (S.follow) { S.follow = false; renderNow(); }
        }, { passive: true });
      }
    }
  }

  function textTab() {
    const ready = S.segs && S.segs.length;
    const dur = ready ? fmt(S.segs[S.segs.length - 1][0]) : "";
    return `<div class="tools">
        <label class="find">${YW.icon("search", 16)}<input type="search" placeholder="Search the transcript" value="${esc(S.q)}" ${ready ? "" : "disabled"} aria-label="Search the transcript"><span class="n" aria-live="polite"></span></label>
        <button class="ib ${S.saved ? "on" : ""}" data-a="save" title="${S.saved ? "Saved" : "Save transcript"}" ${ready ? "" : "disabled"}>${YW.icon("bookmark", 17)}</button>
        ${CUT_TX ? "" : `<button class="ib" data-a="menu" title="Copy or download" ${ready ? "" : "disabled"}>${ic("copy", 17)}</button>`}
      </div>
      <div class="xmeta">${ready ? `${S.segs.length} lines · ${dur}${S.saved ? " · Saved" : ""}` : "&nbsp;"}</div>
      <div class="list"></div><div class="nowslot"></div>`;
  }

  function renderList() {
    const list = root && root.querySelector(".list");
    if (!list) return;
    if (S.needsClick && !S.segs) { list.innerHTML = `<div class="xempty"><div class="xrow"><button class="pw" data-a="retry">Load transcript</button></div></div>`; return; }
    if (S.loading || (!S.segs && !S.err)) { list.innerHTML = `<div class="skel">${[92, 78, 85, 60, 88, 70, 81].map((w) => `<i style="width:${w}%"></i>`).join("")}</div>`; return; }
    if (S.err) { list.innerHTML = `<div class="xempty"><b>No transcript</b>${esc(S.err)}<div class="xrow" style="margin-top:14px"><button class="pg" data-a="retry">Try again</button></div></div>`; return; }
    const idx = matches();
    const n = root.querySelector(".find .n");
    if (n) n.textContent = S.q.trim() ? `${idx.length}` : "";
    if (!idx.length) { list.innerHTML = `<div class="xempty"><b>No matches</b></div>`; return; }
    const focusI = idx.includes(S.active) ? S.active : idx[0];
    list.innerHTML = idx.map((i) => `<div class="ln${i === S.active ? " on" : ""}" role="button" tabindex="${i === focusI ? 0 : -1}" data-i="${i}" data-t="${S.segs[i][0]}"><span class="t">${fmt(S.segs[i][0])}</span><span>${hl(S.segs[i][1])}</span></div>`).join("");
    renderNow();
  }
  function renderNow() {
    const slot = root && root.querySelector(".nowslot");
    if (!slot) return;
    slot.innerHTML = "";
    if (!S.follow && S.segs && S.segs.length && !S.q.trim()) {
      slot.insertAdjacentHTML("beforeend", `<button class="now" data-a="now">${ic("follow", 14)}Follow the video</button>`);
    }
  }

  function qaTab() {
    // YouTube's Ask when it's offered; otherwise Chrome's on-device model over the transcript.
    const yt = canAsk();
    if (!yt) {
      checkLm();
      if (S.lm === null) return `<div class="sum empty"><div class="busy"><span class="dot"></span><span class="msg">Checking on-device AI…</span></div></div>`;
      if (S.lm === "unavailable") return `<div class="sum empty"><span class="fine">Not available for this video</span></div>`;
      // Enabling AI features is the consent; the model is already on this computer, so nothing else needs pressing.
      if (!S.lmOk && S.lm === "available" && nanoOn) S.lmOk = true;
      if (!S.lmOk) return `<div class="sum empty"><div class="xrow"><button class="pw" data-a="lmok">${S.lm === "available" ? ic("spark", 16) + "Ask on this device" : ic("download", 16) + "Download on-device AI"}</button></div></div>`;
      if (!S.segs || !S.segs.length) return `<div class="sum empty">${S.loading ? `<div class="busy"><span class="dot"></span><span class="msg">Loading the transcript…</span></div>`
        : `<div class="xrow"><button class="pw" data-a="retry">Load transcript</button></div>`}</div>`;
    }
    const items = S.qa || [];
    const thread = items.map((it, i) => `<div class="q">${esc(it.q)}</div><div class="a ans">${askHtml(it.a)}${it.src === "device" ? `<span class="src">On this device</span>` : ""}<button class="asave${S.noted && S.noted.has("qa" + it.at) ? " done" : ""}" data-a="qanote" data-i="${i}">${ic("note", 14)}${S.noted && S.noted.has("qa" + it.at) ? "Saved" : "Save to note"}</button></div>`).join("");
    const pending = S.qaPending ? `<div class="q">${esc(S.qaPending)}</div><div class="a ans qa-live"><div class="busy" role="status"><span class="dot"></span><span class="msg">${esc(S.qaBusy)}</span></div></div>` : "";
    const chips = yt && !S.qaBusy && (S.chips || []).length ? `<div class="qchips">${S.chips.map((c) => `<button class="qchip" data-a="qchip" data-q="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : "";
    return `<div class="qlist">${thread}${pending}${S.qaErr ? `<div class="xerr">${esc(S.qaErr)}</div>` : ""}${chips}</div>
      <div class="qin"><textarea rows="1" placeholder="${yt ? "Ask about this video" : "Ask on this device"}" aria-label="Ask about this video" ${S.qaBusy ? "disabled" : ""}></textarea>
        <button class="send" data-a="qsend" aria-label="Send" ${S.qaBusy ? "disabled" : ""}>${ic("send", 17)}</button></div>`;
  }

  function sumTab() {
    const sm = S.summary;
    const ask = canAsk();
    const ready = S.segs && S.segs.length;
    const busy = S.sumBusy ? `<div class="busy" role="status"><span class="dot"></span><span class="msg">${esc(S.sumBusy)}</span></div>` : "";
    const err = S.sumErr ? `<div class="xerr">${esc(S.sumErr)}</div>` : "";
    // Order: YouTube's own Ask, then Claude (when a key exists, next phase), then on-device AI.
    // The on-device model never downloads without its own button press.
    if (!sm) {
      checkNano();
      const nanoBtn = (cls) => !nanoOn ? "" : S.nano === "available"
        ? `<button class="${cls}" data-a="nano" ${ready && !S.sumBusy ? "" : "disabled"}>${ic("spark", 16)}${cls === "pw" ? "Generate" : "On this device"}</button>`
        : S.nano === "downloadable" || S.nano === "downloading"
          ? `<button class="${cls}" data-a="nano" ${ready && !S.sumBusy ? "" : "disabled"}>${ic("download", 16)}Download on-device AI</button>` : "";
      const primary = ask ? `<button class="pw" data-a="ask" ${S.sumBusy ? "disabled" : ""}>${ic("spark", 16)}Generate</button>` : nanoBtn("pw");
      const backup = ask && S.sumErr ? nanoBtn("pg") : "";
      return `<div class="sum empty">
        ${S.sumBusy ? "" : `<div class="xrow">${primary || `<button class="pw" disabled>${ic("spark", 16)}Generate</button>`}${backup}</div>`}
        ${busy}${err}
      </div>`;
    }
    const label = sm.src === "ask" ? "From YouTube Ask" : "On this device · Gemini Nano";
    const body = sm.src === "ask"
      ? `<div class="ans">${askHtml(sm.text)}</div>`
      : `${sm.tldr ? `<p class="gist">${esc(sm.tldr)}</p>` : ""}
         ${(sm.points || []).length ? `<div class="ans"><ul>${sm.points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
         ${(sm.sections || []).map((x) => `<div class="xsec"><span class="tc" role="button" tabindex="0" data-t="${x.t}">${fmt(x.t)}</span><ul>${x.points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>`).join("")}`;
    return `<div class="sum">
      <span class="src">${label}</span>
      ${body}
      ${busy}${err}
      <div class="xrow">
        <button class="pg" data-a="copysum">${ic("copy", 15)}Copy</button>
        <button class="pg${S.noted && S.noted.has("sum") ? " done" : ""}" data-a="sumnote">${ic("note", 15)}${S.noted && S.noted.has("sum") ? "Saved to notes" : "Save to note"}</button>
        <button class="pg" data-a="${sm.src === "ask" && ask ? "ask" : "nano"}" ${S.sumBusy ? "disabled" : ""}>Redo</button>
      </div>
    </div>`;
  }

  // @cut:transcriptExport start
  const menu = () => `<div class="menu" role="menu">
      <button data-a="copy-plain">${ic("copy", 16)}Copy text</button>
      <button data-a="copy-timed">${YW.icon("clock", 16)}Copy with times</button>
      <button data-a="download">${ic("download", 16)}Download as Markdown</button>
    </div>`;
  // @cut:transcriptExport end

  function toast(msg) {
    const box = root && root.querySelector(".tx");
    if (!box) return;
    box.querySelector(".xtoast")?.remove();
    box.insertAdjacentHTML("beforeend", `<div class="xtoast" role="status">${esc(msg)}</div>`);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.querySelector(".xtoast")?.remove(), 1800);
  }

  function seek(t) {
    const v = video();
    if (!v || document.querySelector("#movie_player.ad-showing")) return;
    v.currentTime = Number(t);
    if (v.paused) v.play().catch(() => {});
  }

  function onClick(e) {
    const el = e.target.closest("[data-a], .ln, .tc");
    if (!el) { if (menuOpen) { menuOpen = false; render(); } return; }
    const a = el.dataset.a;
    if (el.classList.contains("ln") || el.classList.contains("tc")) {
      if (String(getSelection && root.getSelection ? root.getSelection() : getSelection()).trim()) return; // selecting text, not seeking
      S.follow = true; renderNow(); seek(el.dataset.t); return;
    }
    if (a !== "menu" && menuOpen) menuOpen = false;
    switch (a) {
      case "close": return setOpen(false);
      case "tab":
        S.tab = el.dataset.tab;
        if (S.tab === "qa" && S.qaLoaded !== S.vid) loadQa(S.vid);
        render();
        if (S.tab === "qa") { qaScroll(); if (canAsk()) peekChips(); else { if (!S.segs && S.loadingVid !== S.vid) { S.err = ""; load(S.vid); } } }
        if (S.tab === "sum") setTimeout(() => S.open && S.tab === "sum" && !S.summary && render(), 1500); return; // Ask may render late
      case "save": return save(!S.saved);
      // @cut:transcriptExport start
      case "menu": menuOpen = !menuOpen; return render();
      case "copy-plain": render(); return copy(plain(), "Transcript copied");
      case "copy-timed": render(); return copy(timed(), "Copied with times");
      case "download": render(); return download();
      // @cut:transcriptExport end
      case "qsend": { const ta = root.querySelector(".qin textarea"); return askQuestion(ta && ta.value); }
      case "lmok": S.lmOk = true; return render(); // the next question may download the model; this press is the yes
      case "qchip": return askQuestion(el.dataset.q, true);
      case "retry": S.segs = null; S.err = ""; S.needsClick = false; render(); return load(S.vid);
      case "now": S.follow = true; renderNow(); return scrollToActive(true);
      case "nano": return (async () => {
        // The model is on this computer: ask before it loads (YW.ai.consent). A download is its own button press.
        const n = (S.segs || []).reduce((k, x) => k + x[1].length + 1, 0);
        if (S.nano === "available" && YW.ai && YW.ai.consent && !(await YW.ai.consent({ label: "summary", n, noYT: !canAsk() }))) return;
        return summarizeLocal();
      })();
      case "ask": return askYouTube();
      case "sumnote": return noteSummary();
      case "qanote": return noteAnswer(Number(el.dataset.i));
      case "copysum": return copy(`${S.title}\n${url()}\n\n${summaryText(S.summary)}`, "Summary copied");
    }
  }

  // ---------- follow the video ----------
  function activeAt(t) {
    const s = S.segs;
    let lo = 0, hi = s.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m][0] <= t + 0.25) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  function scrollToActive(force) {
    const list = root && root.querySelector(".list");
    const row = list && list.querySelector(".ln.on");
    if (!row || (!force && !S.follow)) return;
    const top = row.offsetTop - list.clientHeight * 0.35;
    progScrollAt = Date.now();
    list.scrollTo({ top, behavior: force ? "auto" : "smooth" });
  }
  let boundVideo = null;
  function onTime() {
    if (!S.open || S.tab !== "text" || !S.segs || !S.segs.length || vidNow() !== S.vid) return;
    if (document.querySelector("#movie_player.ad-showing")) return;
    const i = activeAt(boundVideo.currentTime);
    if (i === S.active) return;
    const list = root && root.querySelector(".list");
    list && list.querySelector(".ln.on")?.classList.remove("on");
    S.active = i;
    const row = list && list.querySelector(`.ln[data-i="${i}"]`);
    if (row) row.classList.add("on");
    if (S.follow && Date.now() - userScrollAt > 1500) scrollToActive(false);
  }
  function bindVideo() {
    const v = video();
    if (!v || v === boundVideo) return;
    boundVideo && boundVideo.removeEventListener("timeupdate", onTime);
    boundVideo = v;
    v.addEventListener("timeupdate", onTime);
  }

  // ---------- page lifecycle ----------
  function onNavigate() {
    const v = vidNow();
    if (!v) { if (S.open) setOpen(false); return; }
    bindVideo();
    if (v !== S.vid) {
      reset(v);
      // Only saved or already-seen transcripts load by themselves. YouTube's panel is opened on a click.
      if (S.open) { render(); load(v, false); }
    }
  }
  document.addEventListener("yt-navigate-finish", onNavigate);
  setTimeout(onNavigate, 0);

  // Shift+T on the watch page. T alone is YouTube's theater mode.
  function registerCommands() {
    const C = YW.commands;
    if (!C || !C.register) return false;
    C.register({ id: "transcript.toggle", title: "Transcript", section: "Watch page", icon: "note", scope: "watch",
      keywords: "transcript captions text read copy search", key: "Shift+t", run: () => api.toggle() });
    C.register({ id: "transcript.summary", title: "Summarize this video", section: "Watch page", icon: "note", scope: "watch",
      keywords: "summary gist tldr ai nano ask", run: () => api.summarize() });
    C.register({ id: "transcript.ask", title: "Ask about this video", section: "Watch page", icon: "note", scope: "watch",
      keywords: "question qna ask gemini chat", run: () => api.ask() });
    return true;
  }
  if (!registerCommands()) {
    setTimeout(() => {
      if (registerCommands()) return;
      window.addEventListener("keydown", (e) => {
        if (location.pathname !== "/watch" || e.metaKey || e.ctrlKey || e.altKey || !e.shiftKey || e.code !== "KeyT") return;
        if (e.composedPath().some((n) => n && (n.tagName === "INPUT" || n.tagName === "TEXTAREA" || n.isContentEditable))) return;
        e.preventDefault(); e.stopPropagation(); api.toggle();
      }, true);
    }, 0);
  }

  const api = {
    toggle: () => setOpen(!S.open),
    open: (tab) => { if (tab) S.tab = tab; setOpen(true); },
    close: () => setOpen(false),
    isOpen: () => S.open,
    summarize: async () => {
      S.tab = "sum"; setOpen(true);
      if (S.summary) return;
      if (canAsk()) return askYouTube();
      while (S.loading) await S.loading.catch(() => {});
      if (S.nano === "available" && nanoOn) summarizeLocal();
    },
    // For other features (notes, AI chat): the transcript of the current video, fetched if needed.
    // fromClick: true only when called straight from a person's click; otherwise saved or seen data only.
    async get(vid = vidNow(), { fromClick = false } = {}) {
      if (vid !== S.vid) reset(vid);
      if (!S.segs) await load(vid, fromClick);
      return S.segs ? { vid, title: S.title, channel: S.channel, segs: S.segs, src: S.src } : null;
    },
    ask: (q) => { S.tab = "qa"; setOpen(true); if (S.vid && S.qaLoaded !== S.vid) loadQa(S.vid).then(qaScroll); render(); if (q) askQuestion(q); },
    saved: async () => ((await chrome.storage.local.get("transcripts")).transcripts || {})
  };
  return api;
})();
