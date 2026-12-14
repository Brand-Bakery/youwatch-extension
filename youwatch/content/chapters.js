// Chapters card for YouWatch. Opens from the rail's Chapters button (or Cmd+K "Chapters").
//   - The video has YouTube chapters (or timestamps in the description): the card lists those.
//   - It has none: a Generate pill. On click, the transcript is grouped by topic into chapters by the AI provider.
// Model rules (via YW.ai): runs only on a click, one job at a time through YW.ai.run, a fresh session per part
// that is destroyed after it, no download unless the person presses the download button.
// Long transcripts are split into parts that fit the model's context and the parts' chapters are merged.
// The model call sits behind provider.complete(), so a cloud backend can replace Nano with YW.chapters.setProvider().
// Results: chrome.storage.local "aiChapters" { [videoId]: { list: [{ t, title }], at, src } }, newest 200 kept.
// Other files use: YW.chapters.open(), toggle(), cached(videoId), icon().
window.YW = window.YW || {};
YW.chapters = (() => {
  "use strict";
  const TAG = "[YouWatch AI]";
  const log = (...a) => { try { console.log(TAG, "chapters:", ...a); } catch (e) {} };
  const report = (e) => { try { if (e && e.name !== "AbortError" && YW.err) YW.err.report(e, { src: "chapters" }); } catch (x) {} };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (t) => { t = Math.max(0, Math.floor(t)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); };
  const toS = (t) => String(t).trim().split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
  const isWatch = () => location.pathname === "/watch";
  const vidNow = () => new URLSearchParams(location.search).get("v") || "";
  const video = () => document.querySelector("video.html5-main-video") || document.querySelector("#movie_player video");
  const err = (code, msg) => Object.assign(new Error(msg), { code });

  const P = {
    chapters: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2" fill="currentColor"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor"/><circle cx="4.5" cy="18" r="1.2" fill="currentColor"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z"/>',
    download: '<path d="M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M4 20h16"/>',
    note: '<path d="M5 4h10l4 4v12H5Z"/><path d="M15 4v4h4M8 13h8M8 17h5"/>',
    redo: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>'
  };
  const icon = (n, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[n] || ""}</svg>`;

  // ---------- YouTube's own chapters ----------
  function native() {
    let list = [];
    document.querySelectorAll("ytd-macro-markers-list-item-renderer").forEach((m) => {
      const t = m.querySelector("#time")?.textContent?.trim();
      const title = m.querySelector("#details h4, h4")?.textContent?.trim();
      if (t && title && /^\d/.test(t)) list.push({ t: toS(t), title });
    });
    if (list.length < 2) {
      list = [];
      const cands = [...document.querySelectorAll("ytd-watch-metadata #description-inline-expander, ytd-watch-metadata #description yt-attributed-string, ytd-text-inline-expander")];
      const text = cands.map((c) => c.textContent || "").sort((a, b) => b.length - a.length)[0] || "";
      for (const line of text.split(/\n/)) {
        const m = line.match(/^\s*[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*[-–—:|.]?\s*(.{2,90})$/);
        if (m) list.push({ t: toS(m[1]), title: m[2].trim() });
      }
    }
    const seen = new Set();
    list = list.filter((c) => !seen.has(c.t) && seen.add(c.t)).sort((a, b) => a.t - b.t);
    return list.length >= 2 ? list : [];
  }

  // ---------- saved AI chapters ----------
  const KEY = "aiChapters";
  const mem = new Map();
  let saveLock = Promise.resolve();
  (async () => { try { const all = (await chrome.storage.local.get(KEY))[KEY] || {}; for (const [k, v] of Object.entries(all)) if (v && v.list) mem.set(k, v); } catch (e) {} })();
  try { chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch[KEY]) { mem.clear(); for (const [k, v] of Object.entries(ch[KEY].newValue || {})) if (v && v.list) mem.set(k, v); } }); } catch (e) {}
  function saveChapters(vid, rec) {
    mem.set(vid, rec);
    const r = saveLock.then(async () => {
      const all = (await chrome.storage.local.get(KEY))[KEY] || {};
      all[vid] = rec;
      const keep = Object.entries(all).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 200);
      await chrome.storage.local.set({ [KEY]: Object.fromEntries(keep) });
    });
    saveLock = r.catch(report);
    return r;
  }
  const cached = (vid) => { const r = mem.get(vid); return r && r.list && r.list.length ? r.list : null; };

  // ---------- provider: the only place that calls a model ----------
  // complete({ label, system, prompt, schema, shape, signal }) resolves to the raw JSON text.
  // available() resolves to "available" | "downloadable" | "downloading" | "unavailable" | "off".
  const nano = {
    name: "nano",
    async available() {
      if (!YW.ai || !YW.ai.enabled()) return "off";
      return YW.ai.availability([]);
    },
    complete: ({ label, system, prompt, schema, shape, signal }) => YW.ai.run({ label, system, messages: prompt, schema, shape, signal }),
    download: (onProgress) => YW.ai.download([], onProgress),
    // Nano's context is about 9k tokens; this many transcript characters per part leaves room for the prompt and answer.
    partChars: 9000
  };
  let provider = nano;

  // ---------- transcript -> parts -> chapters ----------
  const SYSTEM =
    "You split a part of a video transcript into chapters by topic. A new chapter starts where the speaker moves to a new subject. " +
    "Each chapter has the time of the transcript line where its topic starts, copied exactly from the brackets, and a short title of 2 to 6 words " +
    "that names the topic in plain words. No numbering, no quotes, no 'Introduction to' padding unless it is the opening.";
  const schemaFor = (max) => ({
    type: "object",
    properties: { chapters: { type: "array", minItems: 1, maxItems: max, items: { type: "object", properties: { time: { type: "string", maxLength: 9 }, title: { type: "string", maxLength: 60 } }, required: ["time", "title"], additionalProperties: false } } },
    required: ["chapters"], additionalProperties: false
  });
  // Transcript lines of at least 15 s, so timestamps stay few and the text stays dense.
  function blocksOf(segs) {
    const out = []; let cur = null;
    for (const [t, s] of segs) {
      if (!cur || t - cur.t >= 15) { cur = { t: Math.floor(t), text: "" }; out.push(cur); }
      cur.text += String(s).replace(/\s+/g, " ").trim() + " ";
    }
    return out.map((b) => ({ t: b.t, line: `[${fmt(b.t)}] ${b.text.trim()}` })).filter((b) => b.line.length > 10);
  }
  function partsOf(blocks, budget) {
    const parts = []; let cur = [], n = 0;
    for (const b of blocks) {
      if (cur.length && n + b.line.length > budget) { parts.push(cur); cur = []; n = 0; }
      cur.push(b); n += b.line.length + 1;
    }
    if (cur.length) parts.push(cur);
    return parts;
  }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  async function chaptersForPart(part, i, n, end, meta, signal) {
    const t0 = part[0].t, t1 = i + 1 < n ? end.next : end.last;
    const span = Math.max(60, t1 - t0);
    const aim = clamp(Math.round(span / 240), 1, 6);
    const prompt = `Video title: ${meta.title || "unknown"}\n` +
      `Transcript part ${i + 1} of ${n}, from ${fmt(t0)} to ${fmt(t1)}:\n\n${part.map((b) => b.line).join("\n")}\n\n` +
      `Split this part into about ${aim} chapter${aim === 1 ? "" : "s"} by topic.` + (i === 0 ? ` The first chapter starts at ${fmt(t0)}.` : "");
    log(`part ${i + 1}/${n}: ${prompt.length} chars, ${part.length} lines, aim ${aim}`);
    const raw = await provider.complete({ label: `chapters ${i + 1}/${n}`, system: SYSTEM, prompt, schema: schemaFor(aim + 2), shape: '{"chapters": [{"time": "m:ss", "title": "2 to 6 words"}]}', signal });
    const j = YW.ai.parseJSON(raw);
    const times = part.map((b) => b.t);
    const snap = (t) => times.reduce((best, x) => (Math.abs(x - t) < Math.abs(best - t) ? x : best), times[0]);
    return (j && Array.isArray(j.chapters) ? j.chapters : []).map((c) => {
      const s = /^\s*\d{1,2}(:\d{1,2}){1,2}\s*$/.test(String(c.time || "")) ? toS(c.time) : NaN;
      const title = String(c.title || "").replace(/^["'\s]+|["'.\s]+$/g, "").replace(/^\d+[.)]\s*/, "").trim();
      return Number.isFinite(s) && title ? { t: snap(clamp(s, t0, t1)), title } : null;
    }).filter(Boolean);
  }
  // Parts are cut at line edges, so a topic running across a cut shows up twice; those, and chapters too short
  // to be useful, fold into the chapter before them. Long videos are capped so the list stays scannable.
  function merge(all, dur) {
    let list = all.slice().sort((a, b) => a.t - b.t);
    if (!list.length) return [];
    list[0] = { ...list[0], t: 0 };
    const out = [];
    for (const c of list) {
      const prev = out[out.length - 1];
      if (prev && (c.t - prev.t < 45 || c.title.toLowerCase() === prev.title.toLowerCase())) continue;
      out.push(c);
    }
    if (dur && out.length > 1 && dur - out[out.length - 1].t < 30) out.pop();
    const max = clamp(Math.round((dur || out[out.length - 1].t + 300) / 150), 3, 20);
    const len = (i) => (i + 1 < out.length ? out[i + 1].t : dur || out[i].t + 300) - out[i].t;
    while (out.length > max) {
      let k = 1; for (let i = 2; i < out.length; i++) if (len(i) < len(k)) k = i;
      out.splice(k, 1);
    }
    return out;
  }
  async function generate(vid, meta, onStep, signal) {
    onStep("Reading the transcript");
    const tr = YW.transcript ? await YW.transcript.get(vid, { fromClick: true }).catch(() => null) : null;
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    if (!tr || !tr.segs || !tr.segs.length) throw err("notranscript", "This video has no transcript.");
    const blocks = blocksOf(tr.segs);
    const v = video();
    const dur = v && isFinite(v.duration) && vidNow() === vid ? Math.floor(v.duration) : Math.floor(tr.segs[tr.segs.length - 1][0] + 10);
    let parts = partsOf(blocks, provider.partChars || 7000);
    log(`${blocks.length} lines, ${parts.length} part(s), ${dur}s`);
    const found = [];
    for (let i = 0; i < parts.length; i++) {
      if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
      onStep(parts.length > 1 ? `Part ${i + 1} of ${parts.length}` : "Finding topics");
      const end = { next: parts[i + 1] ? parts[i + 1][0].t : dur, last: dur };
      try {
        found.push(...await chaptersForPart(parts[i], i, parts.length, end, { title: tr.title || meta.title }, signal));
      } catch (e) {
        // Too long for the model after all: split this part in two and go again.
        if (e && e.name === "QuotaExceededError" && parts[i].length > 4) {
          log(`part ${i + 1} too long, splitting`);
          const h = Math.ceil(parts[i].length / 2);
          parts = [...parts.slice(0, i), parts[i].slice(0, h), parts[i].slice(h), ...parts.slice(i + 1)];
          i--; continue;
        }
        throw e;
      }
    }
    const list = merge(found, dur);
    log(`merged ${found.length} -> ${list.length}`);
    if (list.length < 2) throw err("few", "Couldn't find separate topics in this video.");
    return list;
  }

  // ---------- the card ----------
  const CSS = `
    :host { all: initial; }
    .wrap { font-family: var(--yw-font, "YW Geist"), -apple-system, system-ui, sans-serif; color: #F5F5F7; font-size: 14px; line-height: 1.4; -webkit-font-smoothing: antialiased; }
    button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
    .glass { background: rgba(26,24,22,.78); backdrop-filter: blur(44px) saturate(160%); -webkit-backdrop-filter: blur(44px) saturate(160%); border: 1px solid rgba(255,255,255,.18); box-shadow: inset 0 1px 0 rgba(255,255,255,.18), 0 22px 60px rgba(0,0,0,.5); }
    .card { position: fixed; z-index: 2147483002; width: 360px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); padding: 20px 14px 16px; border-radius: 28px; display: flex; flex-direction: column; gap: 12px; box-sizing: border-box; animation: ch-in .22s ease-out; }
    @keyframes ch-in { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: none; } }
    .hd { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 6px; }
    .hd h3 { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: rgba(245,245,247,.55); display: flex; align-items: center; gap: 8px; }
    .hd h3 .ai { display: inline-flex; color: rgba(245,245,247,.55); }
    .x { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; color: rgba(245,245,247,.7); margin: -6px -2px -6px 0; }
    .x:hover { background: rgba(255,255,255,.14); color: #fff; }
    .list { display: flex; flex-direction: column; gap: 2px; overflow: auto; scrollbar-width: none; min-height: 0; }
    .list::-webkit-scrollbar { display: none; }
    .ch { display: flex; gap: 12px; align-items: baseline; width: 100%; padding: 10px; border-radius: 14px; text-align: left; font-size: 14.5px; }
    .ch:hover { background: rgba(255,255,255,.1); }
    .ch.on { background: rgba(255,255,255,.14); }
    .ch .t { flex: none; min-width: 44px; font-variant-numeric: tabular-nums; font-size: 13px; color: rgba(245,245,247,.6); }
    .ch.on .t { color: #fff; }
    .ch .n { font-weight: 500; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; padding: 0 6px; }
    .btn { height: 38px; padding: 0 16px; border-radius: 999px; font-weight: 600; font-size: 13.5px; background: rgba(255,255,255,.12); color: #F5F5F7; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
    .btn:hover { background: rgba(255,255,255,.2); }
    .btn.w { background: #fff; color: #0A0A0B; }
    .btn.w:hover { background: #e9e9ec; }
    .btn[disabled] { opacity: .45; pointer-events: none; }
    .btn.done { color: #46D369; opacity: 1; }
    .busy { display: flex; align-items: center; gap: 12px; padding: 6px; color: rgba(245,245,247,.85); font-weight: 500; }
    .dot { width: 14px; height: 14px; border-radius: 50%; border: 2px solid rgba(255,255,255,.22); border-top-color: #fff; animation: ch-spin .8s linear infinite; flex: none; }
    @keyframes ch-spin { to { transform: rotate(360deg); } }
    .err { color: #FF8A80; font-weight: 500; padding: 0 6px; }
  `;
  let host = null, root = null, card = null, V = null, tick = 0, unKeys = null;
  let job = null; // { vid, step, ac, p } the generation in flight; it keeps running when the card closes
  function ensureHost() {
    if (host && host.isConnected) return;
    host = document.createElement("div"); host.id = "yw-chapters";
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style><div class="wrap"></div>`;
    (YW.ui && YW.ui.injectFonts) && YW.ui.injectFonts();
    ["keydown", "keypress", "keyup"].forEach((t) => host.addEventListener(t, (e) => e.stopPropagation()));
    document.documentElement.appendChild(host);
  }
  const playerBox = () => {
    const p = document.querySelector("#movie_player") || document.querySelector("video");
    const r = p && p.getBoundingClientRect();
    return r && r.width > 160 && r.height > 100 ? r : null;
  };
  // Left of the rail, top aligned with the Chapters button, kept over the picture and above the controls bar.
  function place() {
    if (!card) return;
    const ov = document.getElementById("yw-over");
    const btn = ov && ov.shadowRoot && ov.shadowRoot.querySelector(".yw-ch-btn");
    const b = btn && btn.offsetParent !== null ? btn.getBoundingClientRect() : null;
    const pr = playerBox();
    const floor = pr ? Math.min(innerHeight - 16, pr.bottom - 76) : innerHeight - 16, ceil = pr ? Math.max(16, pr.top + 16) : 16;
    card.style.maxHeight = Math.max(180, floor - ceil) + "px";
    const h = Math.min(card.offsetHeight || 240, floor - ceil);
    if (b && b.width) {
      const rail = btn.closest(".rail"), rr = rail ? rail.getBoundingClientRect() : b;
      card.style.right = Math.max(16, innerWidth - rr.left + 12) + "px";
      card.style.top = Math.max(ceil, Math.min(b.top, floor - h)) + "px";
    } else {
      card.style.top = ceil + "px";
      card.style.right = Math.max(16, pr ? innerWidth - pr.right + 16 : 16) + "px";
    }
  }
  function close() {
    clearInterval(tick);
    if (card) { card.remove(); card = null; }
    if (unKeys) { unKeys(); unKeys = null; }
    V = null;
  }
  function view(vid) {
    const nat = native();
    if (nat.length) return { vid, k: "list", list: nat, src: "yt" };
    const ai = cached(vid);
    if (ai) return { vid, k: "list", list: ai, src: "ai" };
    if (job && job.vid === vid) return { vid, k: "busy" };
    return { vid, k: "empty" };
  }
  function open() {
    if (!isWatch()) return;
    const vid = vidNow(); if (!vid) return;
    ensureHost();
    V = view(vid);
    if (!card) {
      card = document.createElement("div"); card.className = "card glass";
      root.querySelector(".wrap").appendChild(card);
      card.addEventListener("click", onClick);
      try { const c = card; new ResizeObserver(() => { if (card === c) place(); }).observe(c); } catch (e) {}
      const onKey = (e) => { if (card && e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); close(); } };
      window.addEventListener("keydown", onKey, true);
      unKeys = () => window.removeEventListener("keydown", onKey, true);
      clearInterval(tick); tick = setInterval(mark, 1000);
    }
    paint(); place();
  }
  const toggle = () => (card ? close() : open());
  const head = () => `<div class="hd"><h3>${V && V.src === "ai" ? `<span class="ai">${icon("sparkle", 13)}</span>` : ""}Chapters</h3><button class="x" data-a="close" aria-label="Close">${icon("x", 16)}</button></div>`;
  function paint() {
    if (!card || !V) return;
    let body = "";
    if (V.k === "list") {
      body = `<div class="list">${V.list.map((c, i) => `<button class="ch" data-a="seek" data-t="${c.t}" data-i="${i}"><span class="t">${fmt(c.t)}</span><span class="n">${esc(c.title)}</span></button>`).join("")}</div>
        <div class="row"><button class="btn ${V.noted ? "done" : ""}" data-a="note" ${V.noted ? "disabled" : ""}>${icon("note", 15)}${V.noted === "dup" ? "Already in notes" : V.noted ? "Saved to notes" : "Save to note"}</button>${V.src === "ai" ? `<button class="btn" data-a="regen">${icon("redo", 15)}Regenerate</button>` : ""}</div>`;
    } else if (V.k === "busy") body = `<div class="busy"><span class="dot"></span><span>${esc((job && job.vid === V.vid && job.step) || "Finding topics")}</span></div>`;
    else if (V.k === "download") body = `<div class="row"><button class="btn w" data-a="dl" ${V.dl ? "disabled" : ""}>${icon("download", 16)}${V.dl ? "Downloading " + V.dl + "%" : "Download on-device AI"}</button></div>`;
    else if (V.k === "error") body = `<div class="err">${esc(V.msg)}</div><div class="row"><button class="btn" data-a="gen">Try again</button></div>`;
    else body = `<div class="row"><button class="btn w" data-a="gen">${icon("sparkle", 16)}Generate chapters</button></div>`;
    card.innerHTML = head() + body;
    mark();
  }
  function mark() {
    if (!card || !V || V.k !== "list") return;
    const v = video(); if (!v) return;
    let cur = -1; V.list.forEach((c, i) => { if (v.currentTime >= c.t) cur = i; });
    card.querySelectorAll(".ch").forEach((b) => b.classList.toggle("on", Number(b.dataset.i) === cur));
  }
  function onClick(e) {
    const b = e.target.closest("[data-a]"); if (!b) return;
    const a = b.dataset.a;
    if (a === "close") return close();
    if (a === "seek") { const v = video(); if (v) { v.currentTime = Number(b.dataset.t); v.play && v.play().catch(() => {}); } return mark(); }
    if (a === "gen" || a === "regen") return start(a === "regen");
    if (a === "dl") return startDownload();
    if (a === "note") return saveNote();
  }
  const metaNow = () => ({
    title: document.querySelector("ytd-watch-metadata #title h1")?.textContent?.trim() || document.title.replace(/^\(\d+\)\s*/, "").replace(/ - YouTube$/, ""),
    channel: document.querySelector("ytd-watch-metadata ytd-channel-name a, #owner #channel-name a")?.textContent?.trim() || ""
  });
  async function start(force) {
    const v = V; if (!v) return;
    const vid = v.vid;
    if (job && job.vid === vid) { v.k = "busy"; return paint(); }
    if (!force && cached(vid)) { V = view(vid); return paint(); }
    v.k = "busy"; paint();
    try {
      const need = await provider.available();
      if (need === "off") throw err("off", "Turn on AI features in Settings.");
      if (need === "unavailable") throw err("unavailable", "This computer can't run on-device AI.");
      if (need === "downloadable" || need === "downloading") { if (V === v) { v.k = "download"; paint(); } return; }
      // Asks before the model loads (YW.ai.consent); the cloud provider later can skip this.
      if (provider.name === "nano" && YW.ai && YW.ai.consent && !(await YW.ai.consent({ label: "chapters" }))) { if (V === v) { V = view(vid); paint(); } return; }
      if (job && job.vid === vid) { if (V === v) { v.k = "busy"; paint(); } return; }
      const tm = YW.ai && YW.ai.timer ? YW.ai.timer("chapters") : { done() {}, drop() {} };
      const ac = new AbortController();
      const my = { vid, step: "Reading the transcript", ac };
      job = my;
      const t0 = Date.now();
      my.p = generate(vid, metaNow(), (s) => { my.step = s; if (V && V.vid === vid && V.k === "busy") paint(); }, ac.signal);
      const list = await my.p.finally(() => { if (job === my) job = null; }).then((x) => { tm.done(); return x; }, (e) => { tm.drop(); throw e; });
      log(`done in ${Math.round((Date.now() - t0) / 1000)}s`);
      await saveChapters(vid, { list, at: Date.now(), src: provider.name });
      if (V && V.vid === vid) { V = { vid, k: "list", list, src: "ai" }; paint(); }
    } catch (e) {
      if (e && e.name === "AbortError") return;
      if (!["off", "unavailable", "download", "busy", "notranscript", "few", "timeout"].includes(e && e.code) && e && e.name !== "QuotaExceededError") report(e);
      if (V && V.vid === vid) {
        if (e && e.code === "download") V.k = "download";
        else { V.k = "error"; V.msg = (YW.ai && YW.ai.errText(e)) || (e && e.message) || "Something went wrong. Try again."; }
        paint();
      }
    }
  }
  async function startDownload() {
    const v = V; if (!v) return;
    v.dl = 1; paint();
    try {
      await provider.download((p) => { if (V === v) { v.dl = Math.max(1, Math.round(p * 100)); paint(); } });
      if (V === v) { v.dl = 0; start(false); }
    } catch (e) { if (V === v) { v.k = "error"; v.msg = (YW.ai && YW.ai.errText(e)) || "Couldn't download the model."; v.dl = 0; paint(); } }
  }
  // Same note rows the Summary, Ask and Clickbait cards save: one row on this video, its times become seek chips.
  async function saveNote() {
    const v = V; if (!v || v.k !== "list" || v.noted) return;
    const meta = metaNow(), vid = v.vid;
    const text = ["Chapters", ...v.list.map((c) => `${fmt(c.t)} ${c.title}`)].join("\n");
    try {
      let added = 0;
      await YW.store.update("notes", (n) => {
        n = n || {};
        const cur = n[vid] || { title: meta.title, channel: meta.channel, items: [] };
        cur.title = cur.title || meta.title; cur.channel = cur.channel || meta.channel; cur.updated = Date.now();
        if (!cur.items.some((x) => x.text === text)) { cur.items.push({ t: 0, text, at: Date.now() }); added = 1; }
        n[vid] = cur;
        return n;
      });
      v.noted = added ? "saved" : "dup";
    } catch (e) { report(e); v.noted = null; }
    if (V === v) paint();
  }

  // A different video cancels the job (its model session is destroyed by YW.ai.run) and closes the card.
  document.addEventListener("yt-navigate-finish", () => {
    const vid = vidNow();
    if (job && job.vid !== vid) { log("video changed, cancelling"); job.ac.abort(); job = null; }
    if (card && (!V || V.vid !== vid)) close();
  });
  window.addEventListener("resize", () => setTimeout(place, 60));

  setTimeout(() => {
    const C = YW.commands;
    if (!C || !C.register) return;
    try { C.register({ id: "ai.chapters", title: "Chapters", section: "AI", icon: "transcript", scope: "watch", keywords: "chapters topics sections timestamps generate ai", run: open }); } catch (e) {}
  }, 0);

  return {
    open, close, toggle, cached, native, icon,
    get provider() { return provider; },
    setProvider: (p) => { provider = p && typeof p.complete === "function" ? { ...nano, ...p } : nano; },
    _test: { blocksOf, partsOf, merge, generate }
  };
})();
