// On-device AI for YouWatch: Chrome's built-in Gemini Nano (Prompt API). Everything here sits behind one switch,
// Settings > Transcript & AI > Enable AI features (settings.ai, off by default).
//   - Clickbait check: title + thumbnail against the transcript.
//   - Quiz me: 3 questions after a Learn video.
//   - Snap explainer: ask about a frame note (image input).
//   - Voice input for the Ask box: mic -> audio into Nano (or Chrome's on-device speech recognition) -> text.
// Model rules: one job at a time, a fresh session per job that is destroyed when the job ends, no prewarm,
// and no model download unless the person presses a download button.
// Other files use: YW.ai.enabled(), onChange(fn), queue(fn), run({...}), menu(), attachMic(textarea), mountSnap(el, rec).
window.YW = window.YW || {};
YW.ai = (() => {
  "use strict";
  const html = document.documentElement;
  const store = YW.store;
  const subs = new Set();
  let on = false;
  let recording = false;
  let abortAll = new AbortController();
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (t) => { t = Math.max(0, Math.floor(t)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); };
  const isWatch = () => location.pathname === "/watch";
  const vidNow = () => new URLSearchParams(location.search).get("v") || "";

  // ---------- icons ----------
  const P = {
    ai: '<rect x="6" y="6" width="12" height="12" rx="2.5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4Z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor"/>',
    download: '<path d="M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M4 20h16"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    learn: '<path d="M22 10 12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z"/>',
    check: '<path d="m5 12 5 5L20 7"/>'
  };
  const icon = (n, size = 18) => P[n]
    ? `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[n]}</svg>`
    : (YW.icon ? YW.icon(n, size) : "");

  // ---------- the switch ----------
  function apply(st) {
    const next = !!(st && st.ai === true);
    html.classList.toggle("yw-ai-on", next);
    if (next === on) return;
    on = next;
    if (!on) off();
    subs.forEach((f) => { try { f(on); } catch (e) {} });
  }
  async function boot() {
    try {
      const st = await store.get("settings");
      if (st.ai === undefined) {
        // First run: carry over the older on-device AI switch (settings.nano); it follows this one from now on.
        // Anyone who had the old on-device AI switch on (it defaulted on) keeps their summaries and answers.
        const n = await store.update("settings", (x) => { if (x.ai === undefined) { x.ai = x.nano !== false; x.nano = x.ai; } });
        return apply(n);
      }
      apply(st);
    } catch (e) {}
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.settings) apply(ch.settings.newValue); });
  } catch (e) {}
  boot();

  // Turning the switch off cancels running work and closes every panel. No session outlives its job, so nothing else is held.
  function off() {
    abortAll.abort(); abortAll = new AbortController();
    try { voice.cancel(); } catch (e) {}
    closeCard(); hidePill();
  }

  YW.settingsRows = YW.settingsRows || {};
  (YW.settingsRows.ai = YW.settingsRows.ai || []).push((el, settings) => {
    const paint = (v) => `<div><b>Enable AI features</b><div style="color:#FFB340;font-size:13px;margin-top:3px">Uses about 2-3 GB of extra RAM while it runs</div></div>
      <button class="toggle ${v ? "on" : ""}" data-yw-ai aria-label="Enable AI features" aria-pressed="${v}"></button>`;
    el.insertAdjacentHTML("beforeend", `<div class="set-row" data-yw-ai-row>${paint(settings.ai === true)}</div>`);
    const row = el.querySelector("[data-yw-ai-row]");
    row.addEventListener("click", async (e) => {
      if (!e.target.closest("[data-yw-ai]")) return;
      e.stopPropagation();
      const st = await store.update("settings", (x) => { x.ai = x.ai !== true; x.nano = x.ai; });
      row.innerHTML = paint(st.ai === true);
    });
    const ASK = [["always", "Every time"], ["session", "Once per session"], ["never", "Never"]];
    const seg = (v) => `<div><b>Ask before loading the model</b></div>
      <div class="seg">${ASK.map(([k, l]) => `<button class="${v === k ? "on" : ""}" data-yw-aic="${k}">${l}</button>`).join("")}</div>`;
    el.insertAdjacentHTML("beforeend", `<div class="set-row" data-yw-aic-row>${seg(settings.aiConsent || "session")}</div>`);
    const crow = el.querySelector("[data-yw-aic-row]");
    crow.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-yw-aic]");
      if (!b) return;
      e.stopPropagation();
      const v = b.dataset.ywAic;
      const st = await store.update("settings", (x) => { x.aiConsent = v; });
      if (v !== "session") { try { sessionStorage.removeItem("yw-ai-ok"); } catch (e2) {} }
      crow.innerHTML = seg(st.aiConsent || "session");
    });
  });

  // ---------- model: one job at a time, fresh session per job ----------
  const TAG = "[YouWatch AI]";
  const log = (...a) => { try { console.log(TAG, ...a); } catch (e) {} };
  let lock = Promise.resolve();
  let running = null; // { label, t0, step } of the job holding the model
  const quiet = (e) => e && (e.name === "AbortError" || ["off", "unavailable", "download", "busy"].includes(e.code)); // expected, not bugs
  const queue = (fn, label = "job") => {
    if (running) log(`${label}: waiting for "${running.label}" (running ${Math.round((Date.now() - running.t0) / 1000)}s, at: ${running.step})`);
    const r = lock.then(() => {
      const me = { label, t0: Date.now(), step: "start" };
      running = me;
      return Promise.resolve().then(fn).finally(() => { if (running === me) running = null; });
    });
    lock = r.catch((e) => { if (YW.err && !quiet(e)) YW.err.report(e, { src: "ai" }); });
    return r;
  };
  const err = (code, msg) => Object.assign(new Error(msg), { code });
  const inputs = (kinds = []) => ({
    expectedInputs: [{ type: "text", languages: ["en"] }, ...kinds.map((type) => ({ type }))],
    expectedOutputs: [{ type: "text", languages: ["en"] }]
  });
  async function availability(kinds) {
    if (!("LanguageModel" in self)) return "unavailable";
    try { return await LanguageModel.availability(inputs(kinds)); } catch (e) { return "unavailable"; }
  }
  // Only ever called from a button press.
  function download(kinds, onProgress) {
    if (!on) return Promise.reject(err("off", "AI features are off"));
    return queue(async () => {
      const ui = loading("download");
      const s = await track(LanguageModel.create({ ...inputs(kinds), monitor(m) { m.addEventListener("downloadprogress", (e) => { ui.progress(e.loaded); onProgress && onProgress(e.loaded); }); } }), "download", ui);
      try { s.destroy(); } catch (e) {}
    });
  }
  // One job. messages: a string or [{ role, content }]. schema: JSON schema for the answer. onText: streaming.
  // shape: a one-line example of the JSON, used if the schema-constrained answer stalls and the job is retried without it.
  // Limits: 20 s waiting for another job, 15 s availability, 90 s creating the session, 45-60 s answering. Each step is logged.
  const L = { wait: 20000, avail: 15000, create: 90000, prompt: 60000, schema: 45000 }; // exposed as YW.ai.limits so tests can shorten them
  const stall = (p, ms, what, ac) => {
    let t;
    const timer = new Promise((_, rej) => { t = setTimeout(() => { try { ac && ac.abort(); } catch (e) {} rej(err("timeout", `On-device AI stalled at: ${what}. Open DevTools on this tab and look for "${TAG}" lines.`)); }, ms); });
    return Promise.race([p, timer]).finally(() => clearTimeout(t));
  };
  function run(opts) {
    const label = opts.label || (opts.kinds && opts.kinds[0]) || "text";
    return new Promise((resolve, reject) => {
      let started = false, gone = false;
      const waitT = setTimeout(() => {
        if (started) return;
        gone = true;
        const who = running ? `"${running.label}" (at: ${running.step})` : "another job";
        log(`${label}: gave up waiting for ${who}`);
        reject(err("busy", "Another on-device AI job is still running. Wait for it, or reload the page."));
      }, L.wait);
      queue(async () => {
        clearTimeout(waitT);
        if (gone) return;
        started = true;
        try {
          try { resolve(await runJob(opts, label, opts.schema)); }
          catch (e) {
            // A schema-constrained answer that never finishes is retried once, asking for the JSON in words.
            if (e.code === "timeout" && /prompting \(json schema\)/.test(e.message) && opts.schema && opts.shape && !(opts.signal && opts.signal.aborted)) {
              log(`${label}: retrying without the JSON schema`);
              resolve(await runJob({ ...opts, system: (opts.system ? opts.system + "\n\n" : "") + `Reply with only a JSON object, no other text, shaped like: ${opts.shape}` }, label, null));
            } else throw e;
          }
        } catch (e) { log(`${label}: failed -`, e.name, e.message); reject(e); }
      }, label);
    });
  }
  async function runJob({ kinds = [], system, messages, signal, onText }, label, schema) {
    const step = (x) => { if (running) running.step = x; log(`${label}: ${x}`); };
    if (!on) throw err("off", "AI features are off");
    step(`checking availability ${JSON.stringify(kinds)}`);
    const avail = await stall(availability(kinds), L.avail, "checking availability", null);
    step(`availability: ${avail}`);
    if (avail === "unavailable") throw err("unavailable", "This computer can't run on-device AI.");
    if (avail !== "available") throw err("download", "The on-device model isn't downloaded yet.");
    const ac = new AbortController();
    const link = (s) => { if (!s) return; if (s.aborted) ac.abort(); else s.addEventListener("abort", () => ac.abort(), { once: true }); };
    link(signal); link(abortAll.signal);
    if (ac.signal.aborted) throw new DOMException("Cancelled", "AbortError"); // cancelled while waiting in the queue: never load the model
    let s, ui = null, late = false;
    try {
      step("creating session");
      const t0 = Date.now();
      const created = LanguageModel.create({ ...inputs(kinds), ...(system ? { initialPrompts: [{ role: "system", content: system }] } : {}), signal: ac.signal });
      created.then((x) => { if (late) { try { x.destroy(); } catch (e) {} } }, () => {}); // a session that arrives after a timeout is released at once
      ui = loading(label);
      s = await stall(track(created, label, ui), L.create, "creating session", ac);
      step(`session ready in ${Date.now() - t0} ms (window ${s.contextWindow || s.inputQuota || "?"}, used ${s.contextUsage || s.inputUsage || "?"})`);
      const o = { signal: ac.signal, ...(schema ? { responseConstraint: schema } : {}) };
      const what = schema ? "prompting (json schema)" : "prompting";
      step(what);
      const t1 = Date.now();
      let out;
      if (onText) {
        out = await stall((async () => {
          let text = "";
          for await (const c of s.promptStreaming(messages, o)) { text = text && c.startsWith(text) ? c : text + c; onText(text); }
          return text;
        })(), L.prompt, what, ac);
      } else out = await stall(s.prompt(messages, o), schema ? L.schema : L.prompt, what, ac);
      step(`answered in ${Date.now() - t1} ms, ${String(out).length} chars`);
      return out;
    } catch (e) { late = true; if (ui) ui.end(false); throw e; }
    finally { try { s && s.destroy(); } catch (e) {} } // the model leaves memory as soon as the job ends
  }
  const parseJSON = (t) => {
    try { return JSON.parse(t); } catch (e) { const a = t.indexOf("{"), b = t.lastIndexOf("}"); return JSON.parse(t.slice(a, b + 1)); }
  };
  function errText(e) {
    const c = e && e.code, n = e && e.name;
    if (n === "AbortError") return "";
    if (c === "off") return "Turn on AI features in Settings.";
    if (c === "unavailable") return "This computer can't run on-device AI.";
    if (n === "QuotaExceededError") return "That was too long for the on-device model.";
    if (n === "NotSupportedError") return "This Chrome can't read that input on-device.";
    return (e && e.message) || "Something went wrong. Try again.";
  }

  // ---------- consent + load progress ----------
  // Before any job that loads the model, the person is asked once (settings.aiConsent: "session" default,
  // "always" asks every time, "never" skips). Load and work times are kept on this device (chrome.storage.local
  // "aiTimes") so the prompt and the progress timer can say how long the model will be held.
  const RAM = "about 2-3 GB";
  const DEF = { load: 30000, work: { summary: 25000, ask: 12000, chapters: 40000, check: 15000, quiz: 20000, snap: 10000 } };
  const COLD = 1500; // a session create slower than this was a real model load
  let times = null;
  const loadTimes = async () => { if (!times) { try { times = (await store.get("aiTimes")) || {}; } catch (e) { times = {}; } } return times; };
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  function keepTime(fn) {
    store.update("aiTimes", (x) => { x = x && typeof x === "object" ? x : {}; fn(x); times = x; return x; })
      .catch((e) => { if (YW.err) YW.err.report(e, { src: "ai", ctx: "aiTimes" }); });
  }
  const live = new Set(); // job timers that are running now; model loads are charged to them
  function noteLoad(ms) {
    live.forEach((t) => { t.load += ms; });
    if (ms >= COLD) keepTime((x) => { x.load = [...(x.load || []), Math.round(ms)].slice(-12); });
  }
  // label: summary | ask | chapters | check | quiz | snap. n: transcript characters, when the work grows with it.
  function timer(label, n) {
    const t = { load: 0, t0: Date.now() };
    live.add(t);
    return {
      done() {
        if (!live.delete(t)) return;
        const work = Date.now() - t.t0 - t.load;
        if (work > 0) keepTime((x) => { const j = (x.jobs = x.jobs || {}); j[label] = [...(j[label] || []), n ? { ms: work, n } : { ms: work }].slice(-12); });
      },
      drop() { live.delete(t); }
    };
  }
  async function estimate(label, n) {
    const x = await loadTimes();
    const load = (x.load && x.load.length) ? med(x.load) : DEF.load;
    const s = (x.jobs && x.jobs[label]) || [];
    const rated = s.filter((j) => j.n);
    let work = DEF.work[label] || 15000;
    if (n && rated.length) work = med(rated.map((j) => j.ms / j.n)) * n;
    else if (s.length) work = med(s.map((j) => j.ms));
    return { load, total: load + work };
  }
  const say = (ms) => { const s = Math.max(5, Math.round(ms / 5000) * 5); return s < 60 ? `${s} seconds` : `${Math.round(s / 6) / 10} minutes`.replace(".0 ", " "); };

  // Resolves true when the person says yes. noYT: YouTube offers no Ask or Summary on this video.
  let asking = null;
  async function consent({ label = "ask", n = 0, noYT = false } = {}) {
    if (!on) return false;
    let mode = "session";
    try { mode = (await store.get("settings")).aiConsent || "session"; } catch (e) {}
    if (mode === "never") return true;
    if (mode === "session") { try { if (sessionStorage.getItem("yw-ai-ok") === "1") return true; } catch (e) {} }
    if (asking) return asking;
    const est = await estimate(label, n);
    asking = new Promise((resolve) => {
      ensureHost();
      const box = document.createElement("div");
      box.className = "ask-back";
      box.innerHTML = `<div class="card ask glass" role="dialog" aria-modal="true" aria-label="Load on-device AI">
          <div class="hd"><h3>On-device AI</h3></div>
          <p class="q">${noYT ? "YouTube has no Ask or Summary for this video. " : ""}The on-device model will load and hold ${RAM} of RAM for about ${say(est.total)}. Load it?</p>
          <div class="row"><button class="btn" data-a="yes">Load model</button><button class="btn g" data-a="no">Cancel</button></div>
        </div>`;
      const end = (ok) => {
        window.removeEventListener("keydown", onKey, true);
        box.remove(); asking = null;
        if (ok && mode === "session") { try { sessionStorage.setItem("yw-ai-ok", "1"); } catch (e) {} }
        resolve(ok);
      };
      const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); end(false); }
        else if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); end(true); }
      };
      box.addEventListener("click", (e) => {
        const a = e.target.closest("[data-a]")?.dataset.a;
        if (a === "yes") end(true); else if (a === "no" || e.target === box) end(false);
      });
      window.addEventListener("keydown", onKey, true);
      wrap.appendChild(box);
    });
    return asking;
  }

  // Progress for a model load. Shown only if the load takes longer than 700 ms. progress(f) takes Chrome's
  // downloadprogress fraction; without real download events the bar runs on the estimated load time.
  function loading(label = "ask") {
    let el = null, t0 = Date.now(), est = DEF.load, frac = null, dl = false, raf = 0, ended = false;
    loadTimes().then((x) => { if (x.load && x.load.length) est = med(x.load); });
    const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
    const draw = () => {
      raf = 0;
      if (!el || ended) return;
      const gone = Date.now() - t0;
      let pct, left;
      if (dl && frac > 0) { pct = frac * 100; left = frac < 1 ? gone / frac * (1 - frac) : 0; }
      else { pct = Math.min(95, gone / est * 100); left = est - gone; }
      el.querySelector(".lb-t").textContent = dl ? `Downloading on-device model ${Math.round(pct)}%` : "Loading on-device model";
      el.querySelector(".lb-c").textContent = left > 500 ? clock(left) : "Almost ready";
      el.querySelector(".lb-bar i").style.width = pct.toFixed(1) + "%";
      raf = setTimeout(draw, 250);
    };
    const show = setTimeout(() => {
      if (ended) return;
      ensureHost();
      el = document.createElement("div");
      el.className = "lb glass"; el.setAttribute("role", "status");
      el.innerHTML = `<div class="lb-row"><span class="lb-t"></span><span class="lb-c"></span></div><div class="lb-bar"><i></i></div>`;
      wrap.appendChild(el);
      draw();
    }, 700);
    return {
      progress(f) {
        if (typeof f !== "number") return;
        if (f > 0 && f < 1) dl = true;
        frac = f;
      },
      end(ok) {
        if (ended) return;
        ended = true;
        clearTimeout(show); clearTimeout(raf);
        const ms = Date.now() - t0;
        if (ok && !dl) noteLoad(ms);
        if (el) { const x = el; x.classList.add("out"); setTimeout(() => x.remove(), 220); el = null; }
      }
    };
  }
  // Wraps a promise that creates a model session (LanguageModel or Summarizer).
  function track(p, label, ui) {
    const h = ui || loading(label);
    return Promise.resolve(p).then((x) => { h.end(true); return x; }, (e) => { h.end(false); throw e; });
  }

  // ---------- inputs: thumbnails, frames, transcript ----------
  const b64Blob = (b64, type) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }); };
  const dataBlob = (url) => { const m = /^data:([^;,]+)[^,]*;base64,(.*)$/.exec(url || ""); return m ? b64Blob(m[2], m[1]) : null; };
  // The thumbnail is fetched by the service worker (cross-origin), a single image per click.
  function thumbBlob(vid) {
    return new Promise((res, rej) => {
      try {
        chrome.runtime.sendMessage({ type: "ai-thumb", vid }, (r) => {
          void chrome.runtime.lastError;
          if (r && r.ok) res(b64Blob(r.b64, r.mime || "image/jpeg")); else rej(new Error("Couldn't load the thumbnail."));
        });
      } catch (e) { rej(new Error("Couldn't load the thumbnail.")); }
    });
  }
  // Evenly spaced passages across the whole video, so a long transcript is judged on all of it.
  function excerpt(segs, budget) {
    if (!segs || !segs.length) return "";
    const blocks = []; let cur = null;
    for (const [t, s] of segs) { if (!cur || t - cur.t >= 40) { cur = { t, text: "" }; blocks.push(cur); } cur.text += s + " "; }
    const line = (b, max) => `[${fmt(b.t)}] ${b.text.trim().slice(0, max)}`;
    const total = blocks.reduce((n, b) => n + b.text.length + 8, 0);
    if (total <= budget) return blocks.map((b) => line(b, 1e6)).join("\n");
    const n = Math.max(4, Math.min(blocks.length, Math.floor(budget / 480)));
    const per = Math.floor(budget / n) - 8;
    const out = [];
    for (let i = 0; i < n; i++) out.push(line(blocks[Math.round(i * (blocks.length - 1) / Math.max(1, n - 1))], per));
    return out.join("\n");
  }
  const metaNow = () => ({
    title: document.querySelector("ytd-watch-metadata #title h1")?.textContent?.trim() || document.title.replace(/^\(\d+\)\s*/, "").replace(/ - YouTube$/, ""),
    channel: document.querySelector("ytd-watch-metadata ytd-channel-name a, #owner #channel-name a")?.textContent?.trim() || ""
  });
  async function transcriptFor(vid, fromClick) {
    try { return YW.transcript ? await YW.transcript.get(vid, { fromClick }) : null; } catch (e) { return null; }
  }

  // ---------- saved results ----------
  let resLock = Promise.resolve();
  const results = {
    async all() { return (await chrome.storage.local.get("aiResults")).aiResults || {}; },
    async get(vid) { return (await results.all())[vid] || {}; },
    set(vid, patch) {
      const r = resLock.then(async () => {
        const all = await results.all();
        all[vid] = { ...(all[vid] || {}), ...patch };
        const keep = Object.entries(all).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 150);
        await chrome.storage.local.set({ aiResults: Object.fromEntries(keep) });
      });
      resLock = r.catch(() => {});
      return r;
    }
  };

  // ---------- clickbait check ----------
  const CHECK_SCHEMA = {
    type: "object",
    properties: { score: { type: "integer", minimum: 0, maximum: 100 }, reasons: { type: "array", items: { type: "string", maxLength: 160 }, minItems: 1, maxItems: 3 } },
    required: ["score", "reasons"], additionalProperties: false
  };
  const CHECK_SYSTEM =
    "You judge whether a YouTube video's title and thumbnail overpromise compared with what the video says. " +
    "score is 0 to 100: 0 means the title and thumbnail match the content, 100 means they are bait that the video does not deliver. " +
    "Signs of bait: a claim, secret or result the video never shows, shock faces or arrows that mislead, ALL CAPS hype, a cliffhanger the content never resolves. " +
    "Signs of an honest package: the title names what the video covers and the content does. " +
    "reasons are 1 to 3 short plain sentences, each about a specific mismatch or match, no quotes of the whole title.";
  const verdictOf = (s) => (s < 35 ? "Honest" : s < 65 ? "Exaggerated" : "Clickbait");
  async function checkVideo(vid, onStep) {
    const meta = metaNow();
    onStep && onStep("Reading the video");
    const tr = await transcriptFor(vid, true);
    const title = (tr && tr.title) || meta.title;
    const channel = (tr && tr.channel) || meta.channel;
    const partial = !(tr && tr.segs && tr.segs.length);
    onStep && onStep("Looking at the thumbnail");
    let img = null;
    try { img = await createImageBitmap(await thumbBlob(vid)); } catch (e) { img = null; }
    const text = `Title: ${title}\nChannel: ${channel}\n` + (partial ? "No transcript is available. Judge the title and thumbnail alone." : `Transcript passages from across the video:\n${excerpt(tr.segs, 5200)}`) +
      "\n\nHow clickbait is this title and thumbnail?";
    const content = [{ type: "text", value: text }];
    if (img) content.push({ type: "image", value: img });
    onStep && onStep("Thinking");
    try {
      log(`check: transcript ${tr && tr.segs ? tr.segs.length : 0} segments, thumbnail ${img ? "yes" : "no"}, prompt ${text.length} chars`);
      const raw = await run({ label: "clickbait", kinds: img ? ["image"] : [], system: CHECK_SYSTEM, messages: [{ role: "user", content }], schema: CHECK_SCHEMA, shape: '{"score": 0-100, "reasons": ["short sentence"]}' });
      const j = parseJSON(raw);
      const score = Math.max(0, Math.min(100, Math.round(Number(j.score))));
      if (!Number.isFinite(score)) throw new Error("The model gave no score. Try again.");
      const out = { score, reasons: (j.reasons || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 3), partial, noThumb: !img, at: Date.now() };
      results.set(vid, { check: out, at: out.at }).catch(() => {});
      return out;
    } finally { try { img && img.close(); } catch (e) {} }
  }

  // ---------- quiz ----------
  const QUIZ_SCHEMA = {
    type: "object",
    properties: {
      questions: {
        type: "array", minItems: 3, maxItems: 3,
        items: {
          type: "object",
          properties: { q: { type: "string", maxLength: 200 }, options: { type: "array", items: { type: "string", maxLength: 120 }, minItems: 4, maxItems: 4 }, answer: { type: "integer", minimum: 0, maximum: 3 }, why: { type: "string", maxLength: 200 } },
          required: ["q", "options", "answer", "why"], additionalProperties: false
        }
      }
    },
    required: ["questions"], additionalProperties: false
  };
  const QUIZ_SYSTEM =
    "You write a short quiz that checks whether a viewer understood a video, using only its transcript. " +
    "Write exactly 3 multiple choice questions about different ideas from the video. Each has 4 options with one clearly correct answer; " +
    "wrong options are plausible but wrong according to the transcript. answer is the 0-based index of the correct option. " +
    "why is one short sentence that explains the correct answer. Ask about ideas, not trivia like names or numbers unless they matter.";
  const validQuiz = (j) => j && Array.isArray(j.questions) && j.questions.length === 3 && j.questions.every((q) => q && q.q && Array.isArray(q.options) && q.options.length === 4 && Number.isInteger(q.answer) && q.answer >= 0 && q.answer < 4);
  async function makeQuiz(vid, avoid) {
    const tr = await transcriptFor(vid, true);
    if (!tr || !tr.segs || !tr.segs.length) throw Object.assign(new Error("This video has no transcript to quiz on."), { code: "notranscript" });
    let budget = 6000, last;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const prompt = `Video: ${tr.title || metaNow().title}\n\nTranscript passages from across the video:\n${excerpt(tr.segs, budget)}` +
          (avoid && avoid.length ? `\n\nDo not repeat these questions:\n${avoid.map((q) => "- " + q).join("\n")}` : "") + "\n\nWrite the quiz.";
        log(`quiz: prompt ${prompt.length} chars`);
        const raw = await run({ label: "quiz", system: QUIZ_SYSTEM, messages: prompt, schema: QUIZ_SCHEMA, shape: '{"questions": [{"q": "question", "options": ["a", "b", "c", "d"], "answer": 0, "why": "one sentence"}, ... 3 questions]}' });
        const j = parseJSON(raw);
        if (!validQuiz(j)) throw new Error("The quiz came out malformed. Try again.");
        const quiz = { questions: j.questions.map((q) => ({ q: String(q.q).trim(), options: q.options.map((o) => String(o).trim()), answer: q.answer, why: String(q.why || "").trim() })), at: Date.now() };
        return quiz;
      } catch (e) {
        last = e;
        if (e.name === "QuotaExceededError" && attempt === 0) { budget = Math.floor(budget / 2); continue; }
        if (e.code || e.name === "AbortError") throw e;
        if (attempt === 0) continue;
      }
    }
    throw last;
  }

  // ---------- snap explainer ----------
  const SNAP_SYSTEM =
    "You explain what is on screen in one frame of a YouTube video, for a viewer who is learning. Use the frame and the transcript lines around that moment. " +
    "Be concrete and brief: at most 5 short sentences or bullets, plain text. If the frame shows text, code, a formula or a diagram, say what it means. If you can't tell, say so.";
  async function explainFrame({ rec, question, onText, signal }) {
    let blob = rec.frame ? dataBlob(rec.frame) : null;
    if (!blob) blob = await thumbBlob(rec.v);
    const img = await createImageBitmap(blob, { resizeWidth: 1024, resizeQuality: "medium" });
    try {
      let around = "";
      if (rec.v === vidNow()) {
        const tr = await transcriptFor(rec.v, false); // saved or already seen transcripts only
        if (tr && tr.segs) around = tr.segs.filter(([t]) => t >= rec.t - 60 && t <= rec.t + 30).map(([t, s]) => `[${fmt(t)}] ${s}`).join("\n").slice(0, 2600);
      }
      const q = (question || "").trim() || "What is shown in this frame, and what is the point of it?";
      const text = `Video: ${rec.title || ""}\nChannel: ${rec.channel || ""}\nTime in video: ${fmt(rec.t || 0)}\n` + (around ? `Transcript around this moment:\n${around}\n` : "") + `\nQuestion: ${q}`;
      return await run({ kinds: ["image"], system: SNAP_SYSTEM, messages: [{ role: "user", content: [{ type: "text", value: text }, { type: "image", value: img }] }], signal, onText });
    } finally { try { img.close(); } catch (e) {} }
  }

  // ---------- voice ----------
  const voice = (() => {
    let cur = null; // { stop(commit), cancel() }
    const SRc = () => self.SpeechRecognition || self.webkitSpeechRecognition;
    const SPEECH = { langs: ["en-US"], processLocally: true };
    const setRec = (v) => { recording = v; html.classList.toggle("yw-ai-rec", v); };
    async function speechAvail() {
      const SR = SRc();
      if (!SR || typeof SR.available !== "function") return "unavailable"; // never falls back to cloud recognition
      try { return await SR.available(SPEECH); } catch (e) { return "unavailable"; }
    }
    async function status() {
      const [nano, speech] = await Promise.all([availability(["audio"]), speechAvail()]);
      return { nano, speech };
    }
    const clean = (t) => String(t || "").trim().replace(/^(transcription|transcript)\s*:\s*/i, "").replace(/^["'“”]+|["'“”]+$/g, "").trim();
    async function transcribe(blob, signal) {
      const msg = (value) => [{ role: "user", content: [{ type: "text", value: "Transcribe this audio." }, { type: "audio", value }] }];
      const sys = "You transcribe speech. Reply with only the words that were spoken, in the language spoken. No quotes, labels or commentary. If there is no speech, reply with nothing.";
      try {
        return clean(await run({ kinds: ["audio"], system: sys, messages: msg(blob), signal }));
      } catch (e) {
        if (e.code || e.name === "AbortError" || !/^(TypeError|DataError|NotSupportedError)$/.test(e.name)) throw e;
        const ctx = new AudioContext();
        try {
          const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
          return clean(await run({ kinds: ["audio"], system: sys, messages: msg(buf), signal }));
        } finally { try { ctx.close(); } catch (x) {} }
      }
    }
    // Records until silence (after speech), 30 s, or a stop; then Nano turns the audio into text.
    function recordNano(h) {
      const S = { heard: false, chunks: [], stream: null, ctx: null, rec: null, poll: 0, cap: 0, t0: Date.now(), last: 0, cancelled: false, ac: new AbortController() };
      const teardown = () => {
        clearInterval(S.poll); clearTimeout(S.cap);
        try { S.stream && S.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
        try { S.ctx && S.ctx.state !== "closed" && S.ctx.close(); } catch (e) {}
      };
      const finish = async () => {
        teardown(); setRec(false);
        if (S.cancelled) { cur = null; return h.onState("idle"); }
        if (!S.heard) { cur = null; h.onState("idle"); return h.onError("Didn't hear anything.", "empty"); }
        h.onState("transcribing");
        try {
          const text = await transcribe(new Blob(S.chunks, { type: (S.rec && S.rec.mimeType) || "audio/webm" }), S.ac.signal);
          if (text) h.onText(text); else h.onError("Didn't catch that.", "empty");
        } catch (e) { if (e.name !== "AbortError") h.onError(e.code === "download" ? "Voice model needed" : errText(e) || "Couldn't transcribe that.", e.code || "fail"); }
        finally { cur = null; h.onState("idle"); }
      };
      const ctl = {
        stop(commit = true) {
          S.cancelled = !commit;
          if (S.rec && S.rec.state !== "inactive") S.rec.stop();
          else if (!S.rec) { teardown(); setRec(false); cur = null; h.onState("idle"); S.cancelled = true; }
        },
        cancel() { S.ac.abort(); ctl.stop(false); }
      };
      (async () => {
        S.ctx = new AudioContext(); // created inside the click so the browser lets it run
        try { S.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
        catch (e) { teardown(); setRec(false); cur = null; h.onState("idle"); return h.onError(e.name === "NotAllowedError" ? "Microphone is blocked. Allow it in the site settings." : "No microphone found.", e.name); }
        if (S.cancelled) { teardown(); return; }
        try { await S.ctx.resume(); } catch (e) {}
        S.rec = new MediaRecorder(S.stream);
        S.rec.ondataavailable = (e) => { if (e.data && e.data.size) S.chunks.push(e.data); };
        S.rec.onstop = finish;
        S.rec.start(250);
        h.onState("listening");
        const an = S.ctx.createAnalyser(); an.fftSize = 1024;
        S.ctx.createMediaStreamSource(S.stream).connect(an);
        const buf = new Uint8Array(an.fftSize);
        let voiced = 0;
        S.poll = setInterval(() => {
          an.getByteTimeDomainData(buf);
          let sum = 0; for (let i = 0; i < buf.length; i++) { const d = (buf[i] - 128) / 128; sum += d * d; }
          const now = Date.now();
          if (Math.sqrt(sum / buf.length) > 0.025) { voiced += 100; S.last = now; if (voiced >= 300) S.heard = true; }
          if (S.heard && now - S.last > 1400) ctl.stop(true);
          else if (!S.heard && now - S.t0 > 7000) ctl.stop(true);
        }, 100);
        S.cap = setTimeout(() => ctl.stop(true), 30000);
      })();
      return ctl;
    }
    // Chrome's on-device speech recognition (lighter than the audio model). Same 30 s cap.
    function recordSpeech(h) {
      const r = new (SRc())();
      let text = "", cancelled = false, errored = false;
      r.lang = "en-US"; r.interimResults = true; r.continuous = false; r.processLocally = true;
      const cap = setTimeout(() => { try { r.stop(); } catch (e) {} }, 30000);
      r.onstart = () => h.onState("listening");
      r.onresult = (e) => { text = Array.from(e.results).map((x) => x[0].transcript).join(" ").trim(); };
      r.onerror = (e) => {
        errored = true;
        h.onError(/not-allowed/.test(e.error) ? "Microphone is blocked. Allow it in the site settings." : e.error === "no-speech" ? "Didn't hear anything." : "Couldn't transcribe that.", e.error);
      };
      r.onend = () => {
        clearTimeout(cap); cur = null; setRec(false); h.onState("idle");
        if (!cancelled && !errored) { if (text) h.onText(text); else h.onError("Didn't catch that.", "empty"); }
      };
      try { r.start(); } catch (e) { clearTimeout(cap); cur = null; setRec(false); h.onState("idle"); h.onError("Couldn't start the microphone.", "fail"); return null; }
      return { stop(commit = true) { cancelled = !commit; try { commit ? r.stop() : r.abort(); } catch (e) {} }, cancel() { cancelled = true; try { r.abort(); } catch (e) {} } };
    }
    // h: { onState("listening"|"transcribing"|"idle"), onText(text), onError(message, code), onProgress(0..1) }
    async function toggle(h) {
      if (cur) return cur.stop(true);
      if (!on) return h.onError("Turn on AI features in Settings.", "off");
      cur = { stop() {}, cancel() {} }; // claim the slot while availability is checked
      const st = await status();
      if (!cur) return;
      const useNano = st.nano === "available";
      const useSpeech = !useNano && st.speech === "available";
      if (!useNano && !useSpeech) {
        cur = null;
        const dl = st.speech === "downloadable" || st.speech === "downloading" || st.nano === "downloadable" || st.nano === "downloading";
        if (!dl) return h.onError("Voice input isn't available in this Chrome.", "unavailable");
        h.onError("Downloading the voice model…", "download");
        try {
          if (st.speech === "downloadable" && typeof SRc().install === "function") await SRc().install(SPEECH);
          else await download(["audio"], (p) => h.onProgress && h.onProgress(p));
          h.onError("Voice model ready. Tap the mic again.", "ready");
        } catch (e) { h.onError("Couldn't download the voice model.", "fail"); }
        return;
      }
      setRec(true);
      cur = useNano ? recordNano(h) : recordSpeech(h);
      if (!cur) setRec(false);
    }
    return {
      toggle, status,
      cancel() { if (cur) cur.cancel(); },
      finish() { if (cur) cur.stop(true); },
      get active() { return !!cur; }
    };
  })();

  // While recording, bare keys stay out of YouTube and YouWatch shortcuts, like typing in a field. Esc cancels, Enter finishes.
  // This file loads before commands.js, so this listener runs first.
  ["keydown", "keypress", "keyup"].forEach((type) => window.addEventListener(type, (e) => {
    if (!recording || e.metaKey || e.ctrlKey || e.altKey) return;
    if (type === "keydown" && (e.key === "Escape" || e.key === "Enter")) { e.preventDefault(); if (e.key === "Escape") voice.cancel(); else voice.finish(); }
    e.stopImmediatePropagation(); e.stopPropagation();
  }, true));

  // A mic button next to a textarea. The text lands in the box for the person to review; nothing is sent.
  const MIC_CSS = `
    .ai-mic { width: 34px; height: 34px; flex: none; border-radius: 50%; display: grid; place-items: center; position: relative; color: rgba(245,245,247,.8); background: none; border: 0; cursor: pointer; align-self: flex-end; }
    .ai-mic:hover { background: rgba(255,255,255,.12); color: #fff; }
    .ai-mic.listening { background: #FF453A; color: #fff; animation: ai-pulse 1.4s ease-out infinite; }
    .ai-mic.transcribing { color: #fff; pointer-events: none; }
    .ai-mic.transcribing svg { display: none; }
    .ai-mic.transcribing::after { content: ""; width: 16px; height: 16px; border-radius: 50%; border: 2px solid rgba(255,255,255,.25); border-top-color: #fff; animation: ai-spin .8s linear infinite; }
    .ai-mic .ai-tip { position: absolute; bottom: 42px; right: -6px; white-space: nowrap; padding: 7px 12px; border-radius: 12px; font: 500 12.5px/1.2 -apple-system, system-ui, sans-serif; color: #F5F5F7; background: rgba(30,28,26,.92); border: 1px solid rgba(255,255,255,.16); pointer-events: none; }
    @keyframes ai-pulse { 0% { box-shadow: 0 0 0 0 rgba(255,69,58,.55); } 100% { box-shadow: 0 0 0 12px rgba(255,69,58,0); } }
    @keyframes ai-spin { to { transform: rotate(360deg); } }`;
  function ensureStyle(node, id, css) {
    const root = node.getRootNode();
    const holder = root.querySelector ? root : document;
    if (holder.querySelector && holder.querySelector(`style[data-ai="${id}"]`)) return;
    const st = document.createElement("style"); st.dataset.ai = id; st.textContent = css;
    (root.host ? root : document.head).appendChild(st);
  }
  function attachMic(ta, opts = {}) {
    if (!on || !ta || ta.parentNode.querySelector(".ai-mic")) return null;
    ensureStyle(ta, "mic", MIC_CSS);
    const b = document.createElement("button");
    b.type = "button"; b.className = "ai-mic"; b.setAttribute("aria-label", "Speak your question"); b.title = "Speak your question";
    b.innerHTML = icon("mic", 17);
    ta.insertAdjacentElement("afterend", b);
    let tipT = 0;
    const tip = (m) => {
      b.querySelector(".ai-tip")?.remove(); clearTimeout(tipT);
      if (!m) return;
      const t = document.createElement("span"); t.className = "ai-tip"; t.textContent = m; b.appendChild(t);
      tipT = setTimeout(() => t.remove(), 3500);
    };
    const h = {
      onState: (s) => { b.classList.toggle("listening", s === "listening"); b.classList.toggle("transcribing", s === "transcribing"); b.innerHTML = s === "listening" ? icon("stop", 15) : icon("mic", 17); b.title = s === "listening" ? "Stop" : "Speak your question"; if (s !== "idle") tip(""); },
      onText: (t) => {
        ta.value = (ta.value.trim() ? ta.value.trim() + " " : "") + t;
        ta.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        ta.focus();
        opts.onText && opts.onText(t);
      },
      onError: (m) => tip(m),
      onProgress: (p) => tip(`Downloading voice model ${Math.round(p * 100)}%`)
    };
    b.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the caret where it was
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); voice.toggle(h); });
    return b;
  }

  // ---------- panel host ----------
  let host = null, root = null, wrap = null;
  const CSS = `
    :host { all: initial; }
    .wrap { font-family: var(--yw-font, "YW Geist"), -apple-system, system-ui, sans-serif; color: #F5F5F7; font-size: 14px; line-height: 1.4; -webkit-font-smoothing: antialiased; }
    button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
    .glass { background: rgba(26,24,22,.78); backdrop-filter: blur(44px) saturate(160%); -webkit-backdrop-filter: blur(44px) saturate(160%); border: 1px solid rgba(255,255,255,.18); box-shadow: inset 0 1px 0 rgba(255,255,255,.18), 0 22px 60px rgba(0,0,0,.5); }
    .card { position: fixed; z-index: 2147483002; width: 372px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow: auto; scrollbar-width: none; padding: 20px; border-radius: 28px; display: flex; flex-direction: column; gap: 14px; animation: ai-in .22s ease-out; }
    .card::-webkit-scrollbar { display: none; }
    @keyframes ai-in { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: none; } }
    .hd { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .hd .x { margin: -6px -8px -6px 0; }
    .hd h3 { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: rgba(245,245,247,.55); }
    .x { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; color: rgba(245,245,247,.7); }
    .x:hover { background: rgba(255,255,255,.14); color: #fff; }
    .item { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 14px; border-radius: 16px; text-align: left; font-size: 15px; font-weight: 500; background: rgba(255,255,255,.06); }
    .item:hover { background: rgba(255,255,255,.14); }
    .btn { height: 40px; padding: 0 18px; border-radius: 999px; font-weight: 600; font-size: 14px; background: #fff; color: #0A0A0B; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
    .btn:hover { background: #e9e9ec; }
    .btn.g { background: rgba(255,255,255,.12); color: #F5F5F7; }
    .btn.g:hover { background: rgba(255,255,255,.2); }
    .btn[disabled] { opacity: .45; pointer-events: none; }
    .btn.done { color: #46D369; opacity: 1; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; }
    .score { display: flex; align-items: baseline; gap: 12px; }
    .score b { font-size: 52px; font-weight: 600; letter-spacing: -2px; line-height: 1; font-variant-numeric: tabular-nums; }
    .score span { font-size: 17px; font-weight: 600; }
    .meter { height: 6px; border-radius: 3px; background: rgba(255,255,255,.12); overflow: hidden; }
    .meter i { display: block; height: 100%; border-radius: 3px; transition: width .5s ease; }
    .why { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 10px; }
    .why li { position: relative; padding-left: 16px; color: rgba(245,245,247,.88); font-size: 14px; }
    .why li::before { content: ""; position: absolute; left: 0; top: .6em; width: 6px; height: 6px; border-radius: 50%; background: rgba(245,245,247,.45); }
    .chip { align-self: flex-start; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,.1); color: rgba(245,245,247,.75); }
    .busy { display: flex; align-items: center; gap: 12px; padding: 8px 0; color: rgba(245,245,247,.85); font-weight: 500; }
    .dot { width: 14px; height: 14px; border-radius: 50%; border: 2px solid rgba(255,255,255,.22); border-top-color: #fff; animation: ai-spin .8s linear infinite; flex: none; }
    @keyframes ai-spin { to { transform: rotate(360deg); } }
    .err { color: #FF8A80; font-weight: 500; }
    .steps { display: flex; gap: 6px; }
    .steps i { flex: 1; height: 4px; border-radius: 2px; background: rgba(255,255,255,.14); }
    .steps i.on { background: #fff; }
    .steps i.ok { background: #30D158; }
    .steps i.no { background: #FF453A; }
    .q { margin: 0; font-size: 17px; font-weight: 600; letter-spacing: -.2px; line-height: 1.35; }
    .opts { display: flex; flex-direction: column; gap: 8px; }
    .opt { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 16px; text-align: left; background: rgba(255,255,255,.07); border: 1px solid transparent; font-size: 14.5px; }
    .opt:hover { background: rgba(255,255,255,.14); }
    .opt kbd { flex: none; font: 600 11px/1 var(--yw-font, "YW Geist"), system-ui; padding: 4px 7px; border-radius: 6px; background: rgba(255,255,255,.14); color: rgba(245,245,247,.8); margin-top: 2px; }
    .opt.right { background: rgba(48,209,88,.2); border-color: rgba(48,209,88,.7); }
    .opt.wrong { background: rgba(255,69,58,.2); border-color: rgba(255,69,58,.7); }
    .opt.lock { pointer-events: none; }
    .expl { margin: 0; padding: 12px 14px; border-radius: 16px; background: rgba(255,255,255,.07); color: rgba(245,245,247,.9); }
    .final { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
    .final b { font-size: 52px; font-weight: 600; letter-spacing: -2px; line-height: 1; }
    .pill { position: fixed; z-index: 2147483002; display: inline-flex; align-items: center; gap: 4px; padding: 5px 6px 5px 16px; border-radius: 999px; font-weight: 600; animation: ai-in .22s ease-out; }
    .pill button.go { display: inline-flex; align-items: center; gap: 8px; height: 36px; padding-right: 8px; }
    .ask-back { position: fixed; inset: 0; z-index: 2147483003; display: flex; align-items: center; justify-content: center; box-sizing: border-box; padding: 16px; background: rgba(0,0,0,.38); animation: ai-fade .18s ease-out; }
    .card.ask { position: relative; box-sizing: border-box; width: min(400px, 100%); max-width: 100%; max-height: calc(100vh - 32px); }
    .card.ask .q { font-size: 16px; font-weight: 500; line-height: 1.45; color: rgba(245,245,247,.92); }
    .card.ask .btn:focus-visible { outline: 2px solid rgba(255,255,255,.6); outline-offset: 2px; }
    .lb { position: fixed; z-index: 2147483002; top: 20px; left: 50%; transform: translateX(-50%); width: 340px; max-width: calc(100vw - 32px); box-sizing: border-box; padding: 14px 18px 16px; border-radius: 20px; display: flex; flex-direction: column; gap: 10px; animation: ai-fade .2s ease-out; transition: opacity .2s; }
    .lb.out { opacity: 0; }
    .lb-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 13.5px; font-weight: 600; }
    .lb-c { font-variant-numeric: tabular-nums; color: rgba(245,245,247,.65); white-space: nowrap; }
    .lb-bar { height: 4px; border-radius: 2px; background: rgba(255,255,255,.14); overflow: hidden; }
    .lb-bar i { display: block; height: 100%; width: 0; border-radius: 2px; background: #fff; transition: width .25s linear; }
    @keyframes ai-fade { from { opacity: 0; } to { opacity: 1; } }
  `;
  function ensureHost() {
    if (host && host.isConnected) return;
    host = document.createElement("div"); host.id = "yw-ai";
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="wrap"></div>`;
    wrap = root.querySelector(".wrap");
    (YW.ui && YW.ui.injectFonts) && YW.ui.injectFonts();
    const st = document.createElement("style"); st.textContent = CSS; root.prepend(st);
    ["keydown", "keypress", "keyup"].forEach((t) => host.addEventListener(t, (e) => e.stopPropagation()));
    document.documentElement.appendChild(host);
  }
  const playerBox = () => {
    const p = document.querySelector("#movie_player") || document.querySelector("video");
    const r = p && p.getBoundingClientRect();
    return r && r.width > 160 && r.height > 100 ? r : null;
  };
  // Cards sit in the top right corner of the video frame, or the window when there is no frame.
  // Anchored to the rail's AI button (just left of the rail, top aligned, kept inside the window);
  // otherwise the top right corner of the video frame.
  function place(el) {
    const ov = document.getElementById("yw-over");
    const btn = ov && ov.shadowRoot && ov.shadowRoot.querySelector(".yw-ai-btn");
    const b = btn && btn.offsetParent !== null ? btn.getBoundingClientRect() : null;
    if (b && b.width) {
      const rail = btn.closest(".rail"), rr = rail ? rail.getBoundingClientRect() : b;
      // Stays over the picture and above the player's controls bar, so the seek bar is never covered.
      const pr = playerBox(), floor = pr ? Math.min(innerHeight - 16, pr.bottom - 76) : innerHeight - 16, ceil = pr ? Math.max(16, pr.top + 16) : 16;
      el.style.maxHeight = Math.max(200, floor - ceil) + "px";
      const h = Math.min(el.offsetHeight || 220, floor - ceil);
      el.style.right = Math.max(16, innerWidth - rr.left + 12) + "px";
      el.style.top = Math.max(ceil, Math.min(b.top, floor - h)) + "px";
      return;
    }
    const r = playerBox();
    el.style.top = Math.max(16, (r ? r.top : 0) + 16) + "px";
    el.style.right = Math.max(16, r ? innerWidth - r.right + 16 : 16) + "px";
  }

  // ---------- the card ----------
  let card = null, V = null, token = 0, unKeys = null;
  function closeCard() {
    token++;
    if (card) { card.remove(); card = null; }
    if (unKeys) { unKeys(); unKeys = null; }
    V = null;
  }
  function openCard(next) {
    ensureHost();
    token++;
    V = next;
    if (!card) {
      card = document.createElement("div"); card.className = "card glass";
      wrap.appendChild(card);
      place(card);
      try { const c = card; new ResizeObserver(() => { if (card === c) place(c); }).observe(c); } catch (e) {}
      card.addEventListener("click", onCardClick);
      const onKey = (e) => {
        if (!card) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); return closeCard(); }
        const t0 = e.composedPath()[0], typing = t0 && (/^(INPUT|TEXTAREA|SELECT)$/.test(t0.tagName || "") || t0.isContentEditable);
        if (V && V.k === "quiz" && V.q && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { // digits typed into a note stay in the note
          if (/^[1-4]$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); pick(Number(e.key) - 1); }
          else if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); next_(); }
        }
      };
      window.addEventListener("keydown", onKey, true);
      unKeys = () => window.removeEventListener("keydown", onKey, true);
    }
    paint();
  }
  const head = (title) => `<div class="hd"><h3>${esc(title)}</h3><button class="x" data-a="close" aria-label="Close">${icon("x", 16)}</button></div>`;
  function paint() {
    if (!card || !V) return;
    if (V.k === "menu") {
      card.innerHTML = head("AI") + `<button class="item" data-a="check">${icon("eye", 18)}Clickbait check</button><button class="item" data-a="quiz">${icon("learn", 18)}Quiz me</button>`;
    } else if (V.k === "check") {
      let body;
      if (V.state === "busy") body = `<div class="busy"><span class="dot"></span><span>${esc(V.step || "Checking")}</span></div>`;
      else if (V.state === "download") body = `<button class="btn" data-a="dl" ${V.dl ? "disabled" : ""}>${icon("download", 16)}${V.dl ? "Downloading " + V.dl + "%" : "Download on-device AI"}</button>`;
      else if (V.state === "error") body = `<div class="err">${esc(V.msg)}</div><div class="row"><button class="btn g" data-a="check">Try again</button></div>`;
      else {
        const r = V.res, col = r.score < 35 ? "#30D158" : r.score < 65 ? "#FFB340" : "#FF453A";
        body = `<div class="score"><b>${r.score}</b><span style="color:${col}">${verdictOf(r.score)}</span></div>
          <div class="meter"><i style="width:${r.score}%;background:${col}"></i></div>
          <ul class="why">${r.reasons.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
          ${r.partial ? `<span class="chip">${r.noThumb ? "Title only" : "Title and thumbnail only"}</span>` : r.noThumb ? `<span class="chip">Title and transcript only</span>` : ""}
          <div class="row"><button class="btn g ${r.noted ? "done" : ""}" data-a="note" ${r.noted ? "disabled" : ""}>${r.noted === "dup" ? "Already in notes" : r.noted ? "Saved to notes" : "Save to note"}</button><button class="btn g" data-a="recheck">Check again</button></div>`;
      }
      card.innerHTML = head("Clickbait check") + body;
    } else if (V.k === "quiz") {
      if (V.state === "busy") card.innerHTML = head("Quiz me") + `<div class="busy"><span class="dot"></span><span>${esc(V.step || "Writing questions")}</span></div>`;
      else if (V.state === "download") card.innerHTML = head("Quiz me") + `<button class="btn" data-a="dl" ${V.dl ? "disabled" : ""}>${icon("download", 16)}${V.dl ? "Downloading " + V.dl + "%" : "Download on-device AI"}</button>`;
      else if (V.state === "error") card.innerHTML = head("Quiz me") + `<div class="err">${esc(V.msg)}</div><div class="row"><button class="btn g" data-a="quiz">Try again</button></div>`;
      else if (V.i >= V.quiz.questions.length) {
        card.innerHTML = head("Quiz me") + `<div class="final"><b>${V.score}/${V.quiz.questions.length}</b></div>
          <div class="steps">${V.quiz.questions.map((_, i) => `<i class="${V.marks[i] ? "ok" : "no"}"></i>`).join("")}</div>
          <div class="row"><button class="btn" data-a="done">Done</button><button class="btn g" data-a="again">New questions</button></div>`;
      } else {
        const q = V.quiz.questions[V.i];
        card.innerHTML = head("Quiz me") +
          `<div class="steps">${V.quiz.questions.map((_, i) => `<i class="${i < V.i ? (V.marks[i] ? "ok" : "no") : i === V.i ? "on" : ""}"></i>`).join("")}</div>
          <p class="q">${esc(q.q)}</p>
          <div class="opts">${q.options.map((o, i) => `<button class="opt ${V.picked != null ? "lock" : ""} ${V.picked != null && i === q.answer ? "right" : V.picked === i ? "wrong" : ""}" data-a="pick" data-i="${i}"><kbd>${i + 1}</kbd><span>${esc(o)}</span></button>`).join("")}</div>
          ${V.picked != null ? `${q.why ? `<p class="expl">${esc(q.why)}</p>` : ""}<div class="row"><button class="btn" data-a="next">${V.i === V.quiz.questions.length - 1 ? "See score" : "Next"}</button></div>` : ""}`;
      }
    }
  }
  function onCardClick(e) {
    const b = e.target.closest("[data-a]");
    if (!b) return;
    const a = b.dataset.a;
    if (a === "close" || a === "done") return closeCard();
    if (a === "check") return startCheck(false);
    if (a === "recheck") return startCheck(true);
    if (a === "note") return saveCheckNote();
    if (a === "quiz") return startQuiz(false);
    if (a === "again") return startQuiz(true);
    if (a === "pick") return pick(Number(b.dataset.i));
    if (a === "next") return next_();
    if (a === "dl") return startDownload();
  }
  // Saves the shown result as a note on this video, with the same note rows the Summary and Ask tabs save.
  async function saveCheckNote() {
    const v = V; if (!v || v.k !== "check" || v.state !== "done" || !v.res || v.res.noted) return;
    const r = v.res, vid = v.vid, meta = metaNow();
    const text = [`Clickbait check: ${r.score}/100, ${verdictOf(r.score)}`, ...r.reasons.map((x) => "• " + x),
      r.partial ? (r.noThumb ? "Judged on the title only" : "Judged on the title and thumbnail only") : "", meta.title, `https://www.youtube.com/watch?v=${vid}`].filter(Boolean).join("\n");
    try {
      let added = 0;
      await store.update("notes", (n) => {
        n = n || {};
        const cur = n[vid] || { title: meta.title, channel: meta.channel, items: [] };
        cur.title = cur.title || meta.title; cur.channel = cur.channel || meta.channel; cur.updated = Date.now();
        if (!cur.items.some((x) => x.text === text)) { cur.items.push({ t: 0, text, at: Date.now() }); added = 1; }
        n[vid] = cur;
        return n;
      });
      r.noted = added ? "saved" : "dup";
    } catch (e) { log("save to note failed -", e && e.message); r.noted = null; }
    if (V === v) paint();
  }
  async function startDownload() {
    const v = V; if (!v) return;
    const kinds = v.k === "check" ? ["image"] : [];
    v.dl = 1; paint();
    try {
      await download(kinds, (p) => { if (V === v) { v.dl = Math.max(1, Math.round(p * 100)); paint(); } });
      if (V === v) v.k === "check" ? startCheck(false) : startQuiz(false);
    } catch (e) { if (V === v) { v.state = "error"; v.msg = errText(e) || "Couldn't download the model."; v.dl = 0; paint(); } }
  }
  async function startCheck(force) {
    const vid = vidNow();
    if (!vid) return;
    const my = { k: "check", state: "busy", step: "Checking", vid };
    if (!force) {
      const saved = (await results.get(vid)).check;
      if (saved) { my.state = "done"; my.res = saved; openCard(my); return; }
    }
    openCard(my);
    const tk = token;
    try {
      const need = await availability(["image"]);
      if (tk !== token) return;
      if (need === "downloadable" || need === "downloading") { my.state = "download"; return paint(); }
      if (!(await consent({ label: "check" }))) { if (tk === token) closeCard(); return; }
      if (tk !== token) return;
      const tm = timer("check");
      try { my.res = await checkVideo(vid, (s) => { if (tk === token) { my.step = s; paint(); } }); tm.done(); } catch (e) { tm.drop(); throw e; }
      if (tk !== token) return;
      my.state = "done";
    } catch (e) {
      if (tk !== token || e.name === "AbortError") return;
      if (e.code === "download") my.state = "download";
      else { my.state = "error"; my.msg = errText(e); }
    }
    paint();
  }
  async function startQuiz(fresh) {
    const vid = vidNow();
    if (!vid) return;
    const prev = (await results.get(vid)).quiz;
    const my = { k: "quiz", state: "busy", step: "Writing questions", vid, i: 0, picked: null, score: 0, marks: [] };
    openCard(my);
    const tk = token;
    try {
      const need = await availability([]);
      if (tk !== token) return;
      if (need === "downloadable" || need === "downloading") { my.state = "download"; return paint(); }
      if (!(await consent({ label: "quiz" }))) { if (tk === token) closeCard(); return; }
      if (tk !== token) return;
      const tm = timer("quiz");
      try { my.quiz = await makeQuiz(vid, fresh && prev ? prev.questions.map((q) => q.q) : null); tm.done(); } catch (e) { tm.drop(); throw e; }
      if (tk !== token) return;
      my.state = "ready"; my.q = true;
      results.set(vid, { quiz: my.quiz, at: Date.now() }).catch(() => {});
    } catch (e) {
      if (tk !== token || e.name === "AbortError") return;
      if (e.code === "download") my.state = "download";
      else { my.state = "error"; my.msg = errText(e); }
    }
    paint();
  }
  function pick(i) {
    if (!V || V.k !== "quiz" || V.state !== "ready" || V.picked != null || V.i >= V.quiz.questions.length) return;
    V.picked = i;
    const ok = i === V.quiz.questions[V.i].answer;
    V.marks[V.i] = ok;
    if (ok) V.score++;
    paint();
  }
  function next_() {
    if (!V || V.k !== "quiz" || V.picked == null) return;
    V.i++; V.picked = null;
    if (V.i >= V.quiz.questions.length) results.set(V.vid, { quizScore: V.score, quizAt: Date.now(), at: Date.now() }).catch(() => {});
    paint();
  }
  function menu() {
    if (!on) return;
    if (card && V && V.k === "menu") return closeCard();
    openCard({ k: "menu" });
  }

  // ---------- Quiz me after a Learn video ----------
  let pill = null, pillT = 0;
  function hidePill() { clearTimeout(pillT); if (pill) { pill.remove(); pill = null; } }
  async function learnVideo(vid) {
    try {
      const [s, paths] = await Promise.all([store.get("session"), store.get("paths")]);
      if (YW.sessionActive && YW.sessionActive(s) && s.mood === "learn") return true;
      return (paths || []).some((p) => p.videos.some((v) => v.id === vid));
    } catch (e) { return false; }
  }
  async function offerQuiz() {
    if (!on || !isWatch()) return;
    const vid = vidNow();
    if (!vid || (card && V)) return;
    if (!(await learnVideo(vid))) return;
    if ((await results.get(vid)).quizScore != null) return; // already took it
    ensureHost(); hidePill();
    pill = document.createElement("div"); pill.className = "pill glass";
    const r = playerBox();
    pill.style.bottom = Math.max(24, r ? innerHeight - r.bottom + 72 : 96) + "px";
    pill.style.right = Math.max(24, r ? innerWidth - r.right + 24 : 24) + "px";
    pill.innerHTML = `<button class="go" data-a="go">${icon("learn", 17)}Quiz me</button><button class="x" data-a="x" aria-label="Dismiss">${icon("x", 15)}</button>`;
    pill.addEventListener("click", (e) => {
      const a = e.target.closest("[data-a]")?.dataset.a;
      if (a === "go") { hidePill(); startQuiz(false); } else if (a === "x") hidePill();
    });
    wrap.appendChild(pill);
    pillT = setTimeout(hidePill, 30000);
  }
  // Media "ended" doesn't bubble, so listen in the capture phase.
  document.addEventListener("ended", (e) => { if (e.target && e.target.tagName === "VIDEO" && e.target.classList.contains("html5-main-video")) offerQuiz(); }, true);
  document.addEventListener("yt-navigate-start", () => { hidePill(); if (card && V && V.k !== "menu") closeCard(); });

  // ---------- snap explainer (mounted inside the frame note editor) ----------
  const SNAP_CSS = `
    .ai-snap { display: flex; flex-direction: column; gap: 10px; }
    .ai-snap .ai-lab { font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: rgba(245,245,247,.5); margin-top: 6px; }
    .ai-snap .ai-in { display: flex; align-items: center; gap: 4px; padding: 4px 4px 4px 14px; border-radius: 999px; border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.06); }
    .ai-snap .ai-in:focus-within { border-color: rgba(255,255,255,.34); background: rgba(255,255,255,.09); }
    .ai-snap input { flex: 1; min-width: 0; background: none; border: 0; outline: 0; color: #F5F5F7; font: 14px var(--yw-font, "YW Geist"), -apple-system, system-ui, sans-serif; padding: 8px 0; }
    .ai-snap .ai-mic { align-self: center; }
    .ai-snap .ai-go { height: 34px; padding: 0 14px; border-radius: 999px; background: #fff; color: #0A0A0B; font: 600 13px var(--yw-font, "YW Geist"), system-ui, sans-serif; border: 0; cursor: pointer; white-space: nowrap; }
    .ai-snap .ai-go[disabled] { opacity: .45; pointer-events: none; }
    .ai-snap .ai-ans { font-size: 14px; line-height: 1.5; color: rgba(245,245,247,.92); white-space: pre-wrap; max-height: 220px; overflow: auto; scrollbar-width: none; }
    .ai-snap .ai-ans::-webkit-scrollbar { display: none; }
    .ai-snap .ai-ans:empty { display: none; }
    .ai-snap .ai-ans.err { color: #FF8A80; }
    .ai-snap .ai-ans .ai-spin { display: inline-block; width: 14px; height: 14px; border-radius: 50%; border: 2px solid rgba(255,255,255,.22); border-top-color: #fff; animation: ai-spin .8s linear infinite; vertical-align: -2px; }
    ${MIC_CSS}`;
  function mountSnap(el, getRec) {
    if (!on || !el) return;
    ensureStyle(el, "snap", SNAP_CSS);
    el.innerHTML = `<div class="ai-snap"><span class="ai-lab">Ask AI</span>
      <div class="ai-in"><input placeholder="Ask about this frame" maxlength="300" aria-label="Ask about this frame" spellcheck="false"><button type="button" class="ai-go">Explain</button></div>
      <div class="ai-ans" role="status"></div></div>`;
    const inp = el.querySelector("input"), go = el.querySelector(".ai-go"), ans = el.querySelector(".ai-ans");
    attachMic(inp);
    const mic = el.querySelector(".ai-mic");
    if (mic) { mic.remove(); go.insertAdjacentElement("beforebegin", mic); }
    let tk = 0, ac = null, watch = 0;
    const send = async (dl) => {
      const rec = getRec();
      const my = ++tk;
      // A new question replaces the last one, and closing the frame editor cancels the job (its session is destroyed in run()).
      if (ac) ac.abort();
      ac = new AbortController(); const sig = ac.signal;
      clearInterval(watch); watch = setInterval(() => { if (!el.isConnected) { ac.abort(); clearInterval(watch); } }, 400);
      ans.classList.remove("err");
      ans.innerHTML = `<span class="ai-spin"></span>`;
      go.disabled = true;
      let tm = null;
      try {
        const need = await availability(["image"]);
        if (need === "downloadable" || need === "downloading") {
          if (!dl) { ans.innerHTML = ""; const b = document.createElement("button"); b.type = "button"; b.className = "ai-go"; b.textContent = "Download on-device AI"; b.addEventListener("click", async () => { b.disabled = true; try { await download(["image"], (p) => { b.textContent = `Downloading ${Math.round(p * 100)}%`; }); send(true); } catch (e) { ans.classList.add("err"); ans.textContent = errText(e) || "Couldn't download the model."; } }); ans.appendChild(b); return; }
        }
        if (!(await consent({ label: "snap" }))) { if (my === tk) ans.innerHTML = ""; return; }
        if (my !== tk) return;
        tm = timer("snap");
        let first = true;
        await explainFrame({ rec, question: inp.value, signal: sig, onText: (t) => { if (my === tk) { ans.textContent = t; first = false; } } });
        tm.done();
      } catch (e) {
        if (tm) tm.drop();
        if (my === tk && e.name !== "AbortError") { ans.classList.add("err"); ans.textContent = errText(e) || "Something went wrong. Try again."; }
      } finally { if (my === tk) { go.disabled = false; clearInterval(watch); } }
    };
    go.addEventListener("click", () => send(false));
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(false); } });
  }

  // ---------- commands (Cmd+K palette) ----------
  setTimeout(() => {
    const C = YW.commands;
    if (!C || !C.register) return;
    [
      { id: "ai.check", title: "Clickbait check", section: "AI", icon: "eye", scope: "watch", keywords: "clickbait title thumbnail honest misleading ai", when: () => on, run: () => startCheck(false) },
      { id: "ai.quiz", title: "Quiz me on this video", section: "AI", icon: "learn", scope: "watch", keywords: "quiz test questions learn ai", when: () => on, run: () => startQuiz(false) }
    ].forEach((a) => { try { C.register(a); } catch (e) {} });
  }, 0);

  return {
    enabled: () => on,
    onChange: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    get recording() { return recording; },
    queue, run, availability, limits: L, download, parseJSON, errText,
    consent, loading, track, timer, estimate,
    menu, check: startCheck, quiz: startQuiz,
    attachMic, mountSnap, voice,
    icon
  };
})();
