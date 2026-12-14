// Frame notes: pause a video, draw over the frame (pencil, highlighter, shapes, text), add a note, save.
// Each snippet is tied to the video and the second it was made. It comes back when the video is reopened,
// and it lists in Notes next to the typed notes.
// Storage (chrome.storage.local; the folder sync writes each record to frames/<id>.json, see backup-core.js):
//   "sketch:<id>" = { id, v, t, title, channel, w, h, frame (jpeg data URL | null), shapes, text, thumb, at, updated }
//   notes[v].items gets { t, text, at, sketch: id } so every Notes list already shows it.
// Shapes use a 1000-unit-wide space, so they redraw at any size.
// Drawing style is our own; pencil strokes use perfect-freehand (MIT, content/vendor/freehand.js).
(function () {
  if (window.top !== window) return;
  const { store, ui } = YW;
  const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (s) => ui.fmtTime(s);
  const isWatch = () => location.pathname === "/watch";
  const vid = () => new URLSearchParams(location.search).get("v");
  const video = () => document.querySelector("#movie_player video.html5-main-video") || document.querySelector("video.html5-main-video") || document.querySelector("#movie_player video");
  const KEY = (id) => "sketch:" + id;
  const LW = 1000; // logical width of every frame
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const MOD = MAC ? "⌘" : "Ctrl";

  const COLORS = ["#F5F5F7", "#FF4D3D", "#FFD60A", "#46D369", "#0A84FF"];
  const SIZES = [{ k: "S", w: 4, f: 30 }, { k: "M", w: 8, f: 42 }, { k: "L", w: 14, f: 60 }];
  const TOOLS = [
    ["select", "Select and move", "V"], ["pen", "Pencil", "P"], ["hl", "Highlighter", "H"], ["arrow", "Arrow", "A"],
    ["line", "Line", "L"], ["rect", "Rectangle", "R"], ["ellipse", "Ellipse", "O"], ["text", "Text", "T"], ["eraser", "Eraser", "E"]
  ];

  const P = {
    select: '<path d="M5 3l14 7-6.2 1.8L10 18Z"/>',
    pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    hl: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
    arrow: '<path d="M5 19 19 5"/><path d="M9 5h10v10"/>',
    line: '<path d="M5 19 19 5"/>',
    rect: '<rect x="4" y="5" width="16" height="14" rx="2"/>',
    ellipse: '<ellipse cx="12" cy="12" rx="9" ry="7"/>',
    text: '<path d="M5 7V5h14v2M12 5v14M9 19h6"/>',
    eraser: '<path d="m7 21-4.3-4.3a1 1 0 0 1 0-1.4l10-10a1 1 0 0 1 1.4 0l5.6 5.6a1 1 0 0 1 0 1.4L13 21"/><path d="M22 21H7M5 11l9 9"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    clear: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>'
  };
  const I = (n, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[n] || ""}</svg>`;

  // ---------- storage ----------
  async function getRec(id) { const r = await chrome.storage.local.get(KEY(id)); return r[KEY(id)] || null; }
  async function idsFor(v) {
    const notes = await store.get("notes");
    return ((notes[v] && notes[v].items) || []).filter((it) => it.sketch).sort((a, b) => a.t - b.t);
  }
  async function recsFor(v) {
    const items = await idsFor(v);
    if (!items.length) return [];
    const r = await chrome.storage.local.get(items.map((it) => KEY(it.sketch)));
    return items.map((it) => r[KEY(it.sketch)]).filter(Boolean);
  }
  // Drop drawings whose note row was deleted. Fresh ones are left alone so a save in flight is safe.
  async function sweep() {
    try {
      const all = await chrome.storage.local.get(null);
      const used = new Set();
      Object.values(all.notes || {}).forEach((n) => (n.items || []).forEach((it) => it.sketch && used.add(it.sketch)));
      const dead = Object.keys(all).filter((k) => k.startsWith("sketch:") && !used.has(k.slice(7)) && Date.now() - ((all[k] && all[k].updated) || 0) > 60000);
      if (dead.length) await chrome.storage.local.remove(dead);
    } catch (e) { /* storage busy, try next time */ }
  }

  // ---------- drawing ----------
  const mctx = document.createElement("canvas").getContext("2d");
  const font = (s) => `600 ${s.size}px "YW Geist", -apple-system, system-ui, sans-serif`;
  function textBox(s) {
    mctx.font = font(s);
    const lines = String(s.text || "").split("\n");
    const w = Math.max(...lines.map((l) => mctx.measureText(l || " ").width));
    return { x: s.x, y: s.y, w, h: lines.length * s.size * 1.2 };
  }
  function bbox(s) {
    if (s.type === "pen" || s.type === "hl") {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      s.pts.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
      const p = s.size * (s.type === "hl" ? 1.8 : 0.8);
      return { x: x0 - p, y: y0 - p, w: x1 - x0 + 2 * p, h: y1 - y0 + 2 * p };
    }
    if (s.type === "text") return textBox(s);
    const p = s.size / 2;
    return { x: Math.min(s.x1, s.x2) - p, y: Math.min(s.y1, s.y2) - p, w: Math.abs(s.x2 - s.x1) + 2 * p, h: Math.abs(s.y2 - s.y1) + 2 * p };
  }
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  function hit(s, x, y, tol) {
    if (s.type === "pen" || s.type === "hl") {
      const r = s.size * (s.type === "hl" ? 1.6 : 0.5) + tol;
      for (let i = 0; i < s.pts.length; i++) {
        const a = s.pts[i], b = s.pts[i + 1] || a;
        if (segDist(x, y, a[0], a[1], b[0], b[1]) < r) return true;
      }
      return false;
    }
    if (s.type === "line" || s.type === "arrow") return segDist(x, y, s.x1, s.y1, s.x2, s.y2) < s.size / 2 + tol;
    const b = bbox(s);
    return x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol;
  }
  function moveShape(s, dx, dy) {
    if (s.pts) s.pts = s.pts.map(([x, y, p]) => [x + dx, y + dy, p]);
    else if (s.type === "text") { s.x += dx; s.y += dy; }
    else { s.x1 += dx; s.y1 += dy; s.x2 += dx; s.y2 += dy; }
  }
  function fillOutline(c, pts) {
    if (pts.length < 2) return;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      c.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    c.closePath();
    c.fill();
  }
  function drawShape(c, s) {
    c.save();
    c.globalAlpha = s.op ?? 1;
    c.strokeStyle = c.fillStyle = s.color;
    c.lineWidth = s.size;
    c.lineCap = "round"; c.lineJoin = "round";
    c.shadowColor = "rgba(0,0,0,.35)"; c.shadowBlur = 6;
    if (s.type === "pen") {
      fillOutline(c, YW.getStroke(s.pts, { size: s.size * 1.5, thinning: 0.55, smoothing: 0.6, streamline: 0.45, simulatePressure: !s.pressure, last: !s.live }));
    } else if (s.type === "hl") {
      c.globalAlpha *= 0.38; c.shadowBlur = 0;
      fillOutline(c, YW.getStroke(s.pts, { size: s.size * 3.2, thinning: 0, smoothing: 0.6, streamline: 0.5, simulatePressure: false, last: !s.live }));
    } else if (s.type === "line" || s.type === "arrow") {
      c.beginPath(); c.moveTo(s.x1, s.y1); c.lineTo(s.x2, s.y2); c.stroke();
      if (s.type === "arrow") {
        const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const L = Math.min(Math.max(16, s.size * 3.4), Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * 0.6);
        c.beginPath();
        c.moveTo(s.x2 - L * Math.cos(a - 0.5), s.y2 - L * Math.sin(a - 0.5));
        c.lineTo(s.x2, s.y2);
        c.lineTo(s.x2 - L * Math.cos(a + 0.5), s.y2 - L * Math.sin(a + 0.5));
        c.stroke();
      }
    } else if (s.type === "rect") {
      const x = Math.min(s.x1, s.x2), y = Math.min(s.y1, s.y2), w = Math.abs(s.x2 - s.x1), h = Math.abs(s.y2 - s.y1);
      c.beginPath();
      if (c.roundRect) c.roundRect(x, y, w, h, Math.min(10, w / 4, h / 4)); else c.rect(x, y, w, h);
      c.stroke();
    } else if (s.type === "ellipse") {
      c.beginPath();
      c.ellipse((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, Math.abs(s.x2 - s.x1) / 2, Math.abs(s.y2 - s.y1) / 2, 0, 0, Math.PI * 2);
      c.stroke();
    } else if (s.type === "text" && !s.editing) {
      c.font = font(s); c.textBaseline = "top"; c.shadowBlur = 8; c.shadowColor = "rgba(0,0,0,.6)";
      String(s.text).split("\n").forEach((l, i) => c.fillText(l, s.x, s.y + i * s.size * 1.2));
    }
    c.restore();
  }
  function drawAll(c, shapes, scale, sel) {
    c.save();
    c.scale(scale, scale);
    shapes.forEach((s) => drawShape(c, s));
    if (sel) {
      const b = bbox(sel);
      c.setLineDash([6 / scale, 5 / scale]);
      c.strokeStyle = "rgba(255,255,255,.9)"; c.lineWidth = 1.5 / scale;
      c.strokeRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12);
    }
    c.restore();
  }
  const loadImg = (src) => new Promise((ok) => { if (!src) return ok(null); const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  // Frame + drawing flattened into a small jpeg for lists.
  async function flatten(rec, width) {
    const W = width, H = Math.round(width * rec.h / rec.w);
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const c = cv.getContext("2d");
    c.fillStyle = "#141416"; c.fillRect(0, 0, W, H);
    const img = await loadImg(rec.frame);
    if (img) c.drawImage(img, 0, 0, W, H);
    drawAll(c, rec.shapes, W / LW);
    if (await stampOn()) stampPill(c, W, H, rec.t);
    return cv.toDataURL("image/jpeg", 0.78);
  }
  // The frosted time pill from the editor, burned into the saved image (Settings: snapStamp, on by default).
  async function stampOn() { try { const st = await store.get("settings"); return !st || st.snapStamp !== false; } catch (e) { return true; } }
  function stampPill(c, W, H, t) {
    const u = W / 480, fs = 12 * u, ph = 24 * u, px = 9 * u, m = 10 * u;
    const label = fmt(t);
    c.save();
    c.font = `600 ${fs}px "YW Geist", -apple-system, system-ui, sans-serif`;
    const pw = c.measureText(label).width + px * 2;
    const x = m, y = H - m - ph;
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, pw, ph, ph / 2); else c.rect(x, y, pw, ph);
    c.fillStyle = "rgba(30,28,26,.62)"; c.fill();
    c.strokeStyle = "rgba(255,255,255,.22)"; c.lineWidth = Math.max(1, u); c.stroke();
    c.fillStyle = "#F5F5F7"; c.textBaseline = "middle";
    c.fillText(label, x + px, y + ph / 2 + 0.5 * u);
    c.restore();
  }

  function grabFrame(v) {
    if (!v || !v.videoWidth) return null;
    const W = Math.min(1280, v.videoWidth), H = Math.round(W * v.videoHeight / v.videoWidth);
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    try {
      cv.getContext("2d").drawImage(v, 0, 0, W, H);
      return { src: cv.toDataURL("image/jpeg", 0.82), w: W, h: H };
    } catch (e) { return null; } // the frame can't be read; we fall back to the video thumbnail
  }

  // ---------- host ----------
  const CSS = `
    :host { all: initial; }
    .wrap { font-family: "YW Geist", -apple-system, system-ui, sans-serif; color: #F5F5F7; font-size: 14px; line-height: 1.35; -webkit-font-smoothing: antialiased; }
    .glass { background: rgba(30,28,26,.62); backdrop-filter: blur(40px) saturate(150%); -webkit-backdrop-filter: blur(40px) saturate(150%); border: 1px solid rgba(255,255,255,.18); box-shadow: inset 0 1px 0 rgba(255,255,255,.18), 0 18px 50px rgba(0,0,0,.45); }
    button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
    kbd { font: 600 11px/1 "YW Geist", system-ui; padding: 3px 6px; border-radius: 6px; background: rgba(255,255,255,.14); color: rgba(245,245,247,.8); }
    .kicker { font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: #FF4D3D; }

    /* pause pill */
    .pillbar { position: fixed; z-index: 2147483001; display: flex; gap: 8px; transform: translateX(-50%); transition: opacity .35s, transform .35s; }
    .pillbar.gone { opacity: 0; pointer-events: none; transform: translate(-50%, -4px); }
    .pb { height: 42px; padding: 0 10px 0 16px; border-radius: 999px; display: inline-flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 500; white-space: nowrap; }
    .pb.n { padding: 0 16px 0 14px; }
    .pb:hover { background: rgba(255,255,255,.18); }
    .tray { position: fixed; z-index: 2147483001; width: 360px; max-height: 60vh; overflow: auto; padding: 10px; border-radius: 22px; display: flex; flex-direction: column; gap: 4px; transform: translateX(-50%); }
    .tray .lab { padding: 6px 8px 4px; font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: rgba(245,245,247,.5); }
    .ti { display: grid; grid-template-columns: 128px 1fr; gap: 12px; align-items: center; padding: 6px; border-radius: 14px; text-align: left; }
    .ti:hover { background: rgba(255,255,255,.1); }
    .ti img { width: 128px; aspect-ratio: 16/9; object-fit: cover; border-radius: 10px; background: rgba(255,255,255,.06); }
    .ti b { font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .ti span { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 13px; color: rgba(245,245,247,.7); margin-top: 2px; }

    /* note that pops up when playback reaches it */
    .snap { position: fixed; z-index: 2147483001; width: 240px; aspect-ratio: 16/9; padding: 0; border-radius: 16px; overflow: hidden; animation: snapin .35s cubic-bezier(.2,.9,.3,1.2); transition: opacity .3s, transform .3s; }
    .snap img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .snap .stamp { position: absolute; left: 8px; bottom: 8px; height: 24px; padding: 0 9px; border-radius: 999px; font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; font-variant-numeric: tabular-nums; }
    .snap.out { opacity: 0; transform: translateY(8px) scale(.97); }
    @keyframes snapin { from { opacity: 0; transform: scale(1.08); filter: brightness(2); } }
    .card { position: fixed; z-index: 2147483001; display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 14px 0 4px; border-radius: 999px; font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; cursor: pointer; animation: up .25s ease; transition: opacity .3s; }
    .card img { width: 56px; height: 32px; object-fit: cover; border-radius: 999px; }
    .card svg { color: rgba(245,245,247,.7); }
    .card.out { opacity: 0; }
    @keyframes up { from { opacity: 0; transform: translateY(10px); } }

    /* editor */
    .ed { position: fixed; inset: 0; z-index: 2147483600; display: grid; grid-template-columns: minmax(0,1fr) 360px; gap: 24px; padding: 24px; background: rgba(8,8,9,.74); backdrop-filter: blur(24px); -webkit-backdrop-filter: blur(24px); animation: fade .2s ease; }
    @keyframes fade { from { opacity: 0; } }
    .stage { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; min-width: 0; min-height: 0; }
    .bar { display: flex; align-items: center; gap: 4px; padding: 6px; border-radius: 999px; flex: none; }
    .bar .sep { width: 1px; height: 24px; background: rgba(255,255,255,.14); margin: 0 6px; }
    .tb { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; color: rgba(245,245,247,.82); position: relative; }
    .tb:hover { background: rgba(255,255,255,.12); color: #fff; }
    .tb.on { background: rgba(255,255,255,.24); color: #fff; box-shadow: inset 0 0 0 1px rgba(255,255,255,.3); }
    .tb:disabled { opacity: .35; cursor: default; background: none; }
    .sw { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; }
    .sw i { width: 18px; height: 18px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(0,0,0,.25); }
    .sw.on { box-shadow: 0 0 0 2px #fff; }
    .sz { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 600; color: rgba(245,245,247,.75); }
    .op { display: inline-flex; align-items: center; gap: 8px; padding: 0 8px 0 6px; height: 34px; }
    .op input { width: 84px; accent-color: #F5F5F7; cursor: pointer; }
    .op b { font-size: 12px; font-weight: 600; color: rgba(245,245,247,.75); width: 34px; font-variant-numeric: tabular-nums; }
    .sz.on { background: rgba(255,255,255,.24); color: #fff; }
    .board { position: relative; border-radius: 18px; overflow: hidden; box-shadow: 0 30px 90px rgba(0,0,0,.6), 0 0 0 1px rgba(255,255,255,.1); background: #141416; flex: none; }
    .board img, .board canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .board img { object-fit: cover; pointer-events: none; user-select: none; }
    .board canvas { touch-action: none; }
    .board .te { position: absolute; margin: 0; padding: 0; border: 0; outline: 1px dashed rgba(255,255,255,.6); outline-offset: 4px; background: transparent; resize: none; overflow: hidden; white-space: pre; font-weight: 600; line-height: 1.2; font-family: "YW Geist", -apple-system, system-ui, sans-serif; text-shadow: 0 0 8px rgba(0,0,0,.6); min-width: 20px; }
    .stamp { position: absolute; left: 14px; bottom: 14px; height: 30px; padding: 0 12px; border-radius: 999px; display: inline-flex; align-items: center; font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; pointer-events: none; }
    .hint { position: absolute; left: 50%; bottom: -2px; transform: translate(-50%, 100%); font-size: 13px; color: #E8A87C; opacity: 0; transition: opacity .2s; white-space: nowrap; }
    .hint.on { opacity: 1; }
    .side { border-radius: 28px; padding: 24px; display: flex; flex-direction: column; gap: 14px; min-height: 0; align-self: start; box-sizing: border-box; overflow: hidden; }
    .side h2 { font-size: 20px; font-weight: 600; letter-spacing: -.4px; line-height: 1.25; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .side .lab { font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: rgba(245,245,247,.5); margin-top: 6px; }
    .side textarea { width: 100%; flex: 1; min-height: 80px; resize: none; padding: 14px 16px; border-radius: 18px; border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.06); color: #F5F5F7; font: 15px/1.5 "YW Geist", -apple-system, system-ui, sans-serif; outline: none; box-sizing: border-box; }
    .side textarea:focus { border-color: rgba(255,255,255,.34); background: rgba(255,255,255,.09); }
    .side .sub { font-size: 13px; color: rgba(245,245,247,.6); line-height: 1.45; }
    .side .keys { font-size: 12.5px; color: rgba(245,245,247,.55); display: grid; grid-template-columns: auto 1fr; gap: 6px 10px; align-items: center; margin-top: auto; }
    .side .keys kbd { justify-self: start; }
    .side .row { display: flex; gap: 10px; align-items: center; margin-top: 4px; flex: none; }
    .bw { height: 46px; padding: 0 22px; border-radius: 999px; background: #fff; color: #0A0A0B; font-weight: 600; font-size: 15px; display: inline-flex; align-items: center; gap: 8px; }
    .bw:hover { background: #e9e9ec; }
    .bg { height: 46px; padding: 0 18px; border-radius: 999px; font-weight: 500; font-size: 15px; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.16); }
    .bg:hover { background: rgba(255,255,255,.16); }
    .del { margin-left: auto; font-size: 13px; color: rgba(245,245,247,.55); }
    .del:hover { color: #FF4D3D; }
    .close { position: absolute; top: 0; left: 0; width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; }
    .sink { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
    @media (max-width: 980px) { .ed { grid-template-columns: 1fr; grid-template-rows: minmax(0,1fr) auto; } .side textarea { min-height: 80px; } .side .keys { display: none; } }
  `;
  let H = null;
  function host() {
    if (H && H.host.isConnected) return H;
    const el = document.createElement("div");
    el.id = "yw-sketch";
    const root = el.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="wrap"><div class="layer"></div></div>`;
    // Own styles only: app.css has classes with the same short names (.bg, .card), so it stays out.
    const st = document.createElement("style"); st.textContent = CSS; root.prepend(st);
    if (ui.injectFonts) ui.injectFonts();
    ["keypress", "keyup"].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
    root.addEventListener("click", onClick);
    (document.fullscreenElement || document.documentElement).appendChild(el);
    H = { host: el, root, layer: root.querySelector(".layer") };
    return H;
  }
  // Follow the player into fullscreen so the pill still shows there.
  document.addEventListener("fullscreenchange", () => {
    if (!H) return;
    const want = document.fullscreenElement || document.documentElement;
    if (H.host.parentNode !== want) want.appendChild(H.host);
    place();
  });
  const $ = (sel) => H && H.root.querySelector(sel);
  const toast = (m) => (YW.palette && YW.palette.toast ? YW.palette.toast(m) : console.log("YouWatch:", m));

  // ---------- pause pill, tray, reminder card ----------
  let mine = []; // this video's sketches
  let mineFor = null;
  async function refreshMine() {
    const v = vid();
    mineFor = v;
    mine = v ? await recsFor(v) : [];
    renderPill();
  }
  function playerRect() {
    const p = document.querySelector("#movie_player") || video();
    const r = p && p.getBoundingClientRect();
    return r && r.width > 120 && r.height > 80 ? r : null;
  }
  function pillWanted() {
    const v = video();
    if (!isWatch() || !v || ed) return false;
    if (document.querySelector("#movie_player.ad-showing")) return false;
    return v.paused && !v.ended && v.readyState >= 2;
  }
  function renderPill() {
    host();
    let bar = $(".pillbar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "pillbar gone";
      H.layer.appendChild(bar);
    }
    const n = mine.length;
    bar.innerHTML = `<button class="pb glass" data-act="draw" title="Draw on this frame (B)">${I("pen", 17)}<span>Draw</span><kbd>B</kbd></button>
      ${n ? `<button class="pb n glass" data-act="tray" title="Frame notes on this video">${I("note", 17)}<span>${n}</span></button>` : ""}`;
    if (!bar.dataset.hk) {
      bar.dataset.hk = "1";
      bar.addEventListener("mouseenter", () => { overBar = true; place(); });
      bar.addEventListener("mouseleave", () => { overBar = false; wake(); });
    }
    place();
  }
  let peekUntil = 0, awakeUntil = 0, overBar = false, wakeT = 0;
  // Shown for 2s after a pause or a mouse move over the player, then it fades so the frame stays clear.
  function wake() {
    awakeUntil = Date.now() + 2000;
    place();
    clearTimeout(wakeT); wakeT = setTimeout(place, 2050);
  }
  document.addEventListener("mousemove", (e) => {
    if (!isWatch() || ed) return;
    const r = playerRect();
    if (r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom && pillWanted()) wake();
  }, { passive: true });
  function place() {
    if (!H) return;
    const bar = $(".pillbar"), tray = $(".tray"), card = $(".card");
    const r = playerRect();
    const now = Date.now();
    const show = r && !ed && ((pillWanted() && (now < awakeUntil || overBar || tray)) || (now < peekUntil && mine.length));
    if (bar) {
      bar.classList.toggle("gone", !show);
      if (r) { bar.style.left = r.left + r.width / 2 + "px"; bar.style.top = r.top + 18 + "px"; /* same row as the cinema controls (watch.js .cc-tl / .cc-tr) */ }
    }
    if (tray) { if (!r || ed || !show) tray.remove(); else { tray.style.left = r.left + r.width / 2 + "px"; tray.style.top = r.top + 18 + 42 + 10 + "px"; } }
    if (card && r) { card.style.left = r.left + 16 + "px"; card.style.top = r.bottom - 72 - card.offsetHeight + "px"; }
  }
  async function openTray() {
    if ($(".tray")) return $(".tray").remove();
    const t = document.createElement("div");
    t.className = "tray glass";
    t.innerHTML = mine.map((r) => `
      <button class="ti" data-act="open" data-id="${esc(r.id)}"><img src="${r.thumb || ""}" alt=""><div><b>${fmt(r.t)}</b><span>${esc(r.text || (r.kind === "snap" ? "Snapshot" : "Sketch"))}</span></div></button>`).join("");
    H.layer.appendChild(t);
    place();
  }
  const shown = new Map(); // id -> last time the reminder card showed
  // A small toast when playback reaches a saved note. Click opens it. Gone after 1.5s.
  function showCard(r) {
    $(".card")?.remove();
    const c = document.createElement("button");
    c.className = "card glass";
    c.dataset.act = "open"; c.dataset.id = r.id;
    c.title = r.text || "";
    c.innerHTML = `<img src="${r.thumb || ""}" alt="">${I(r.kind === "snap" ? "select" : "pen", 14)}<span>${fmt(r.t)}</span>`;
    c.querySelector("svg").outerHTML = I(r.kind === "snap" ? "note" : "pen", 14);
    H.layer.appendChild(c);
    place();
    clearTimeout(showCard.t);
    showCard.t = setTimeout(() => { c.classList.add("out"); setTimeout(() => c.remove(), 300); }, 1500);
  }
  function onTime() {
    const v = video();
    if (!v || v.paused || ed || !mine.length || mineFor !== vid()) return;
    const now = v.currentTime;
    for (const r of mine) {
      if (now >= r.t - 0.3 && now <= r.t + 1.5 && Date.now() - (shown.get(r.id) || 0) > 15000) { shown.set(r.id, Date.now()); showCard(r); break; }
    }
  }

  // ---------- editor ----------
  let ed = null; // editor state
  // ---------- draft: kept in the page's own localStorage while editing ----------
  // If the extension reloads mid-edit, chrome.* calls die ("Extension context invalidated"). The draft survives
  // that, and the next load of this video saves it (pending) or reopens it.
  const DRAFT = "ywSketchDraft";
  const alive = () => { try { return !!chrome.runtime && !!chrome.runtime.id; } catch (e) { return false; } };
  function saveDraft(pending) {
    if (!ed) return;
    try {
      localStorage.setItem(DRAFT, JSON.stringify({ rec: { ...ed.rec, text: ed.el.querySelector("#sk-text").value }, shapes: ed.shapes.filter((x) => !x.editing || x.text), pending: !!pending, at: Date.now() }));
    } catch (e) { /* page storage full; the live editor still has it */ }
  }
  let draftT = 0;
  const draftSoon = () => { clearTimeout(draftT); draftT = setTimeout(() => saveDraft(false), 400); };
  function readDraft() { try { return JSON.parse(localStorage.getItem(DRAFT) || "null"); } catch (e) { return null; } }
  function dropDraft() { clearTimeout(draftT); try { localStorage.removeItem(DRAFT); } catch (e) {} }

  async function open(existingId, draft) {
    if (ed) return;
    const v = video();
    let rec = draft ? { ...draft.rec, shapes: draft.shapes } : existingId ? await getRec(existingId) : null;
    if (existingId && !rec) return toast("That frame note is gone");
    if (!rec) {
      if (!isWatch() || !v) return toast("Open a video first");
      if (document.querySelector("#movie_player.ad-showing")) return toast("Wait for the ad to finish");
      v.pause();
      const f = grabFrame(v);
      const meta = metaNow();
      rec = { id: "", v: vid(), t: Math.floor(v.currentTime || 0), title: meta.title, channel: meta.channel,
        w: f ? f.w : 1280, h: f ? f.h : 720, frame: f ? f.src : null, shapes: [], text: "" };
    } else if (v && rec.v === vid()) { v.pause(); if (Math.abs(v.currentTime - rec.t) > 1) v.currentTime = rec.t; }
    if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch (e) {} }
    host();
    $(".tray")?.remove(); $(".card")?.remove();
    const LH = LW * rec.h / rec.w;
    ed = { rec, LH, shapes: structuredClone(rec.shapes || []), undo: [], redo: [], tool: "pen", color: COLORS[1], size: 1,
      sel: null, drag: null, cur: null, text: null, dirty: false, scale: 1, escAt: 0, op: 1 };
    const el = document.createElement("div");
    el.className = "ed";
    el.innerHTML = `
      <div class="stage">
        <button class="close tb glass" data-act="cancel" title="Close (Esc)">${I("x", 18)}</button>
        <div class="bar glass">
          ${TOOLS.map(([k, n, key]) => `<button class="tb" data-tool="${k}" title="${n} (${key})">${I(k)}</button>`).join("")}
          <span class="sep"></span>
          ${COLORS.map((c, i) => `<button class="sw" data-color="${c}" title="Color ${i + 1}"><i style="background:${c}"></i></button>`).join("")}
          <span class="sep"></span>
          ${SIZES.map((s, i) => `<button class="sz" data-size="${i}" title="Size ${s.k}">${s.k}</button>`).join("")}
          <span class="sep"></span>
          <label class="op" title="Opacity"><input type="range" min="10" max="100" step="5" value="100" id="sk-op"><b id="sk-opv">100%</b></label>
          <span class="sep"></span>
          <button class="tb" data-act="undo" title="Undo (${MOD}Z)">${I("undo")}</button>
          <button class="tb" data-act="redo" title="Redo (${MOD}⇧Z)">${I("redo")}</button>
          <button class="tb" data-act="clear" title="Clear drawing">${I("clear")}</button>
        </div>
        <div class="board">
          ${rec.frame ? `<img src="${rec.frame}" alt="">` : `<img src="https://i.ytimg.com/vi/${encodeURIComponent(rec.v)}/hqdefault.jpg" alt="">`}
          <canvas></canvas>
          <span class="stamp glass">${fmt(rec.t)}</span>
        </div>
        <span class="hint" id="hint"></span>
        <input class="sink" aria-hidden="true" tabindex="-1">
      </div>
      <aside class="side glass">
        <span class="kicker">Frame note · ${fmt(rec.t)}</span>
        <h2>${esc(rec.title || "This video")}</h2>
        <span class="lab">Your note</span>
        <textarea id="sk-text" maxlength="2000" placeholder="Note"></textarea>
        ${YW.ai && YW.ai.enabled() ? '<div class="aisnap"></div>' : ""}
        <div class="row">
          <button class="bw" data-act="save">${YW.icon ? YW.icon("check", 17) : ""} Save note</button>
          <button class="bg" data-act="cancel">Cancel</button>
          ${rec.id ? `<button class="del" data-act="delete">Delete</button>` : ""}
        </div>
      </aside>`;
    H.layer.appendChild(el);
    ed.el = el;
    if (YW.ai && YW.ai.enabled()) { const ab = el.querySelector(".aisnap"); if (ab) YW.ai.mountSnap(ab, () => ed && ed.rec); }
    ed.board = el.querySelector(".board");
    ed.cv = el.querySelector("canvas");
    ed.ctx = ed.cv.getContext("2d");
    ed.sink = el.querySelector(".sink");
    const ta = el.querySelector("#sk-text");
    ta.value = rec.text || "";
    ta.addEventListener("input", () => { ed.dirty = true; draftSoon(); });
    if (draft) { ed.dirty = true; if (!draft.rec.id) ed.rec.text = ""; }
    // Toolbar clicks keep focus where it was (text being typed, or the key sink).
    el.querySelector(".bar").addEventListener("mousedown", (e) => { if (e.target.type !== "range") e.preventDefault(); });
    const op = el.querySelector("#sk-op");
    op.addEventListener("pointerdown", () => { if (ed.sel) snap(); });
    op.addEventListener("input", () => setOpacity(Number(op.value) / 100));
    op.addEventListener("change", () => { if (!ed.text) ed.sink.focus({ preventScroll: true }); });
    // Focus parks on a hidden input, so the shortcut registry treats bare keys as typing and leaves them to us.
    el.addEventListener("pointerup", (e) => {
      const t = e.composedPath()[0];
      if (ed && !(t && t.closest && t.closest("textarea"))) setTimeout(() => ed && !ed.text && ed.sink.focus({ preventScroll: true }), 0);
    });
    bindBoard();
    syncBar();
    layout();
    place();
    ed.sink.focus({ preventScroll: true });
  }
  function metaNow() {
    const title = document.querySelector("ytd-watch-metadata #title h1")?.textContent?.trim() || document.title.replace(/^\(\d+\)\s*/, "").replace(/ - YouTube$/, "");
    const channel = document.querySelector("ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a")?.textContent?.trim() || "";
    return { title, channel };
  }
  function layout() {
    if (!ed) return;
    const stage = ed.el.querySelector(".stage");
    const r = stage.getBoundingClientRect();
    const availW = r.width - 8, availH = r.height - 52 - 16 - 30;
    const ar = ed.rec.w / ed.rec.h;
    let w = availW, h = w / ar;
    if (h > availH) { h = availH; w = h * ar; }
    w = Math.max(200, Math.floor(w)); h = Math.max(120, Math.floor(w / ar));
    ed.board.style.width = w + "px"; ed.board.style.height = h + "px";
    const dpr = window.devicePixelRatio || 1;
    ed.cv.width = Math.round(w * dpr); ed.cv.height = Math.round(h * dpr);
    ed.view = { w, h, dpr };
    ed.scale = w / LW;
    // The note panel matches the frame: same top edge, same height.
    const side = ed.el.querySelector(".side");
    if (getComputedStyle(ed.el).gridTemplateColumns.split(" ").length > 1) {
      const er = ed.el.getBoundingClientRect(), br = ed.board.getBoundingClientRect();
      side.style.marginTop = Math.max(0, br.top - er.top - 24) + "px";
      side.style.height = h + "px";
    } else { side.style.marginTop = ""; side.style.height = ""; }
    if (ed.text) placeText();
    redraw();
  }
  window.addEventListener("resize", () => { layout(); place(); });
  function redraw() {
    if (!ed) return;
    const c = ed.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, ed.cv.width, ed.cv.height);
    drawAll(c, ed.shapes, ed.scale * ed.view.dpr, ed.sel);
    const u = ed.el.querySelector('[data-act="undo"]'), rd = ed.el.querySelector('[data-act="redo"]');
    if (u) u.disabled = !ed.undo.length;
    if (rd) rd.disabled = !ed.redo.length;
    if (ed.dirty) draftSoon();
  }
  // Opacity applies to the selected element, or to what you draw next.
  function setOpacity(o) {
    if (ed.sel) ed.sel.op = o; else ed.op = o;
    if (ed.text) { ed.text.shape.op = o; ed.text.ta.style.opacity = o; }
    syncOp(); redraw();
  }
  function syncOp() {
    const o = ed.sel ? (ed.sel.op ?? 1) : ed.op;
    const r = ed.el.querySelector("#sk-op");
    r.value = Math.round(o * 100);
    ed.el.querySelector("#sk-opv").textContent = Math.round(o * 100) + "%";
  }
  function syncBar() {
    ed.el.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === ed.tool));
    ed.el.querySelectorAll("[data-color]").forEach((b) => b.classList.toggle("on", b.dataset.color === ed.color));
    ed.el.querySelectorAll("[data-size]").forEach((b) => b.classList.toggle("on", Number(b.dataset.size) === ed.size));
    ed.cv.style.cursor = ed.tool === "select" ? "default" : ed.tool === "text" ? "text" : ed.tool === "eraser" ? "cell" : "crosshair";
  }
  function snap() { ed.undo.push(JSON.stringify(ed.shapes)); if (ed.undo.length > 100) ed.undo.shift(); ed.redo = []; ed.dirty = true; }
  function undo() { if (!ed.undo.length) return; commitText(); ed.redo.push(JSON.stringify(ed.shapes)); ed.shapes = JSON.parse(ed.undo.pop()); ed.sel = null; redraw(); }
  function redo() { if (!ed.redo.length) return; ed.undo.push(JSON.stringify(ed.shapes)); ed.shapes = JSON.parse(ed.redo.pop()); ed.sel = null; redraw(); }
  function setTool(t) { commitText(); ed.tool = t; if (t !== "select") ed.sel = null; syncBar(); syncOp(); redraw(); }
  function setColor(c) {
    ed.color = c;
    if (ed.sel) { snap(); ed.sel.color = c; }
    if (ed.text) { ed.text.shape.color = c; ed.text.ta.style.color = c; }
    syncBar(); redraw();
  }
  function setSize(i) {
    ed.size = i;
    if (ed.sel) { snap(); ed.sel.size = ed.sel.type === "text" ? SIZES[i].f : SIZES[i].w; }
    if (ed.text) { ed.text.shape.size = SIZES[i].f; placeText(); }
    syncBar(); redraw();
  }
  function pt(e) {
    const r = ed.cv.getBoundingClientRect();
    return [(e.clientX - r.left) / ed.scale, (e.clientY - r.top) / ed.scale, e.pointerType === "pen" ? e.pressure : 0.5];
  }
  function topHit(x, y) {
    const tol = 8 / ed.scale;
    for (let i = ed.shapes.length - 1; i >= 0; i--) if (hit(ed.shapes[i], x, y, tol)) return ed.shapes[i];
    return null;
  }
  function bindBoard() {
    const cv = ed.cv;
    cv.addEventListener("mousedown", (e) => e.preventDefault()); // a click on the canvas must not steal focus from the text box
    cv.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const [x, y, p] = pt(e);
      if (ed.text) { commitText(); if (ed.tool === "text") return; }
      ed.sink.focus({ preventScroll: true });
      cv.setPointerCapture(e.pointerId);
      const t = ed.tool, w = SIZES[ed.size].w;
      if (t === "pen" || t === "hl") {
        snap();
        ed.cur = { type: t, pts: [[x, y, p]], color: ed.color, size: w, op: ed.op, pressure: e.pointerType === "pen", live: true };
        ed.shapes.push(ed.cur);
      } else if (["line", "arrow", "rect", "ellipse"].includes(t)) {
        snap();
        ed.cur = { type: t, x1: x, y1: y, x2: x, y2: y, color: ed.color, size: w, op: ed.op };
        ed.shapes.push(ed.cur);
      } else if (t === "text") {
        startText({ type: "text", x, y: y - SIZES[ed.size].f * 0.6, text: "", color: ed.color, size: SIZES[ed.size].f, op: ed.op }, true);
        return;
      } else if (t === "select") {
        const h = topHit(x, y);
        ed.sel = h;
        syncOp();
        if (h) { snap(); ed.drag = { x, y, moved: false }; }
      } else if (t === "eraser") {
        snap();
        ed.cur = { erase: true };
        eraseAt(x, y);
      }
      redraw();
    });
    cv.addEventListener("pointermove", (e) => {
      if (!ed.cur && !ed.drag) {
        if (ed.tool === "select") cv.style.cursor = topHit(...pt(e)) ? "move" : "default";
        return;
      }
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of evs.length ? evs : [e]) {
        const [x, y, p] = pt(ev);
        if (ed.drag) { moveShape(ed.sel, x - ed.drag.x, y - ed.drag.y); ed.drag.x = x; ed.drag.y = y; ed.drag.moved = true; }
        else if (ed.cur.erase) eraseAt(x, y);
        else if (ed.cur.pts) { const l = ed.cur.pts[ed.cur.pts.length - 1]; if (Math.hypot(x - l[0], y - l[1]) > 0.6) ed.cur.pts.push([x, y, p]); }
        else {
          let x2 = x, y2 = y;
          if (e.shiftKey) {
            const dx = x - ed.cur.x1, dy = y - ed.cur.y1;
            if (ed.cur.type === "rect" || ed.cur.type === "ellipse") { const m = Math.max(Math.abs(dx), Math.abs(dy)); x2 = ed.cur.x1 + Math.sign(dx || 1) * m; y2 = ed.cur.y1 + Math.sign(dy || 1) * m; }
            else { const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), d = Math.hypot(dx, dy); x2 = ed.cur.x1 + d * Math.cos(a); y2 = ed.cur.y1 + d * Math.sin(a); }
          }
          ed.cur.x2 = x2; ed.cur.y2 = y2;
        }
      }
      redraw();
    });
    const up = () => {
      if (ed.drag) { if (!ed.drag.moved) ed.undo.pop(); ed.drag = null; }
      if (ed.cur) {
        const c = ed.cur;
        if (c.erase) { if (ed.undo[ed.undo.length - 1] === JSON.stringify(ed.shapes)) ed.undo.pop(); }
        else if (c.pts) delete c.live;
        else if (Math.hypot(c.x2 - c.x1, c.y2 - c.y1) < 3) { ed.shapes.pop(); ed.undo.pop(); }
        ed.cur = null;
      }
      redraw();
    };
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    cv.addEventListener("dblclick", (e) => {
      const [x, y] = pt(e);
      const h = topHit(x, y);
      if (h && h.type === "text") { snap(); startText(h, false); }
    });
  }
  function eraseAt(x, y) {
    const tol = 10 / ed.scale;
    const before = ed.shapes.length;
    ed.shapes = ed.shapes.filter((s) => !hit(s, x, y, tol));
    if (ed.shapes.length !== before) ed.sel = null;
  }
  // Text goes in a real textarea on top of the board, then becomes a shape.
  function startText(shape, isNew) {
    commitText();
    if (isNew) { snap(); ed.shapes.push(shape); }
    shape.editing = true;
    ed.sel = null;
    const ta = document.createElement("textarea");
    ta.className = "te";
    ta.value = shape.text;
    ta.style.color = shape.color;
    ta.style.opacity = shape.op ?? 1;
    ta.spellcheck = false;
    ed.board.appendChild(ta);
    ed.text = { shape, ta, isNew };
    placeText();
    ta.addEventListener("input", () => { shape.text = ta.value; placeText(); ed.dirty = true; });
    ta.addEventListener("blur", () => setTimeout(() => { if (ed && ed.text && ed.text.ta === ta) commitText(); }, 0));
    redraw();
    ta.focus({ preventScroll: true });
  }
  function placeText() {
    const { shape, ta } = ed.text, s = ed.scale;
    ta.style.left = shape.x * s + "px";
    ta.style.top = shape.y * s + "px";
    ta.style.fontSize = shape.size * s + "px";
    const lines = (ta.value || " ").split("\n");
    mctx.font = font(shape);
    const w = Math.max(...lines.map((l) => mctx.measureText(l || " ").width));
    ta.style.width = Math.max(20, w * s + 12) + "px";
    ta.style.height = lines.length * shape.size * 1.2 * s + 4 + "px";
  }
  function commitText() {
    if (!ed || !ed.text) return;
    const { shape, ta } = ed.text;
    ed.text = null;
    delete shape.editing;
    shape.text = ta.value.replace(/\s+$/, "");
    ta.remove();
    if (!shape.text) ed.shapes = ed.shapes.filter((s) => s !== shape);
    if (ed.tool === "text") { /* stay on text so the next click adds another */ }
    ed.sink.focus({ preventScroll: true });
    redraw();
  }
  function hint(msg) {
    const h = ed.el.querySelector("#hint");
    h.textContent = msg; h.classList.add("on");
    clearTimeout(hint.t); hint.t = setTimeout(() => h.classList.remove("on"), 2200);
  }
  function close(force) {
    if (!ed) return;
    commitText();
    const typed = ed.el.querySelector("#sk-text").value !== (ed.rec.text || "");
    if (!force && (ed.dirty || typed)) {
      if (Date.now() - ed.escAt > 2500) { ed.escAt = Date.now(); return hint("You have unsaved changes. Press Esc again to discard, or save."); }
    }
    ed.el.remove();
    ed = null;
    dropDraft();
    place();
  }
  // Writes the drawing and its row in notes[v]. Throws on storage errors.
  async function persist(rec, label) {
    if (!rec.id) { rec.id = "sk" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); rec.at = Date.now(); }
    rec.thumb = await flatten(rec, 480);
    await chrome.storage.local.set({ [KEY(rec.id)]: rec });
    await store.update("notes", (n) => {
      n[rec.v] = n[rec.v] || { title: rec.title, channel: rec.channel, items: [] };
      const nn = n[rec.v];
      if (rec.title) nn.title = rec.title;
      if (rec.channel) nn.channel = rec.channel;
      nn.updated = Date.now();
      const it = nn.items.find((x) => x.sketch === rec.id);
      if (it) it.text = label; else nn.items.push({ t: rec.t, text: label, at: rec.at, sketch: rec.id });
    });
    return rec;
  }
  async function save() {
    if (!ed) return;
    commitText();
    const text = ed.el.querySelector("#sk-text").value.trim();
    if (!ed.shapes.length && !text) return hint("Draw something or write a note first.");
    const btn = ed.el.querySelector('[data-act="save"]');
    btn.disabled = true;
    const rec = { ...ed.rec, shapes: ed.shapes, text, updated: Date.now() };
    if (rec.kind === "snap" && rec.shapes.length) rec.kind = "sketch";
    saveDraft(false);
    try {
      if (!alive()) throw new Error("Extension context invalidated");
      await persist(rec, text || (rec.kind === "snap" ? "Snapshot" : "Frame sketch"));
    } catch (e) {
      btn.disabled = false;
      const msg = String(e && e.message || e);
      if (/context invalidated/i.test(msg) || !alive()) {
        saveDraft(true);
        btn.innerHTML = "Reload to save";
        btn.dataset.act = "reload";
        return hint("YouWatch was updated. Reload the page and this note saves itself.");
      }
      return hint(/quota/i.test(msg) ? "Storage is full. Delete a few old frame notes and try again." : "Couldn't save: " + msg);
    }
    shown.set(rec.id, Date.now());
    close(true);
    toast(`Frame note saved at ${fmt(rec.t)}`);
    refreshMine();
  }
  // ---------- quick snap: one key, saved in the background, video keeps playing ----------
  async function quickSnap() {
    if (ed || !isWatch()) return;
    const v = video();
    if (!v || document.querySelector("#movie_player.ad-showing")) return;
    const f = grabFrame(v);
    if (!f) return toast("This video's frames can't be captured");
    const meta = metaNow();
    const t = Math.floor(v.currentTime || 0);
    const desc = (document.querySelector("ytd-watch-metadata #description-inline-expander, ytd-watch-metadata #description, ytd-text-inline-expander")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 280);
    const rec = { id: "", kind: "snap", v: vid(), t, title: meta.title, channel: meta.channel, desc, url: `https://www.youtube.com/watch?v=${vid()}&t=${t}s`,
      w: f.w, h: f.h, frame: f.src, shapes: [], text: "", updated: Date.now() };
    snapPreview(f.src, t, null);
    try { await persist(rec, "Snapshot"); }
    catch (e) { return toast(/quota/i.test(String(e && e.message)) ? "Storage is full, snapshot not saved" : "Snapshot not saved"); }
    shown.set(rec.id, Date.now()); // no reminder card for something just captured
    const pv = $(".snap");
    if (pv) pv.dataset.id = rec.id;
    refreshMine();
  }
  async function snapPreview(src, t) {
    host();
    $(".snap")?.remove();
    const st = await store.get("settings").catch(() => ({}));
    const sec = Math.max(0.5, Math.min(30, Number(st && st.snapPreviewSec) || 2.5));
    const el = document.createElement("button");
    el.className = "snap glass";
    el.dataset.act = "opensnap";
    el.innerHTML = `<img src="${src}" alt=""><span class="stamp glass">${fmt(t)}</span>`;
    H.layer.appendChild(el);
    const r = playerRect();
    if (r) { el.style.right = innerWidth - r.right + 16 + "px"; el.style.bottom = innerHeight - r.bottom + 72 + "px"; }
    else { el.style.right = "24px"; el.style.bottom = "24px"; }
    clearTimeout(snapPreview.t);
    snapPreview.t = setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 300); }, sec * 1000);
  }
  async function remove() {
    if (!ed || !ed.rec.id) return;
    if (Date.now() - (remove.at || 0) > 2500) { remove.at = Date.now(); return hint("Press Delete again to remove this frame note."); }
    const { id, v } = ed.rec;
    await store.update("notes", (n) => { if (n[v]) n[v].items = n[v].items.filter((x) => x.sketch !== id); });
    await chrome.storage.local.remove(KEY(id));
    close(true);
    toast("Frame note deleted");
    refreshMine();
  }

  // ---------- clicks and keys ----------
  function onClick(e) {
    const b = e.target.closest("[data-act],[data-tool],[data-color],[data-size]");
    if (!b) return;
    if (b.dataset.tool) return setTool(b.dataset.tool);
    if (b.dataset.color) return setColor(b.dataset.color);
    if (b.dataset.size) return setSize(Number(b.dataset.size));
    switch (b.dataset.act) {
      case "draw": return open();
      case "tray": return openTray();
      case "open": return open(b.dataset.id);
      case "cardx": return b.closest(".card")?.remove();
      case "opensnap": if (b.dataset.id) { b.remove(); return open(b.dataset.id); } return;
      case "save": return save();
      case "reload": saveDraft(true); return location.reload();
      case "cancel": return close();
      case "delete": return remove();
      case "undo": return undo();
      case "redo": return redo();
      case "clear": if (ed.shapes.length) { snap(); ed.shapes = []; ed.sel = null; redraw(); } return;
    }
  }
  // While the editor is open every key stays inside it: YouTube's player and the YouWatch shortcuts never see it.
  const TOOL_KEYS = { v: "select", p: "pen", h: "hl", a: "arrow", l: "line", r: "rect", o: "ellipse", t: "text", e: "eraser" };
  window.addEventListener("keydown", (e) => {
    if (!ed) return;
    e.stopImmediatePropagation(); e.stopPropagation();
    const t = (e.composedPath && e.composedPath()[0]) || e.target;
    const mod = MAC ? e.metaKey : e.ctrlKey;
    const k = (e.key || "").toLowerCase();
    if (mod && k === "enter") { e.preventDefault(); return save(); }
    if (t && t.type === "range") { if (e.key === "Escape") ed.sink.focus({ preventScroll: true }); return; }
    if (ed.text && t === ed.text.ta) { if (e.key === "Escape") { e.preventDefault(); commitText(); } return; }
    if (t && t.id === "sk-text") { if (e.key === "Escape") { e.preventDefault(); ed.sink.focus({ preventScroll: true }); } return; }
    if (mod && k === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if (mod && k === "y") { e.preventDefault(); return redo(); }
    if (mod || e.altKey) return;
    if (e.key === "Escape") { e.preventDefault(); if (ed.sel) { ed.sel = null; return redraw(); } return close(); }
    if ((e.key === "Delete" || e.key === "Backspace") && ed.sel) { e.preventDefault(); snap(); ed.shapes = ed.shapes.filter((s) => s !== ed.sel); ed.sel = null; return redraw(); }
    if (TOOL_KEYS[k]) { e.preventDefault(); return setTool(TOOL_KEYS[k]); }
    if (/^[1-5]$/.test(k)) { e.preventDefault(); return setColor(COLORS[Number(k) - 1]); }
    if (k === "n") { e.preventDefault(); return ed.el.querySelector("#sk-text").focus(); }
    if (k === "[" || k === "]") { e.preventDefault(); return setSize(Math.max(0, Math.min(2, ed.size + (k === "]" ? 1 : -1)))); }
    if (e.key === " " || e.key.length === 1 || e.key.startsWith("Arrow")) e.preventDefault(); // no player keys underneath
  }, true);
  ["keyup", "keypress"].forEach((type) => window.addEventListener(type, (e) => { if (ed) { e.stopImmediatePropagation(); e.stopPropagation(); } }, true));

  // ---------- thumbnails inside other YouWatch views ----------
  // Any <img data-yw-sketch="id"> gets that drawing. On the watch page a click opens it.
  async function hydrate(root) {
    if (!root) return;
    const imgs = [...root.querySelectorAll("img[data-yw-sketch]")].filter((i) => !i.dataset.ywDone);
    if (!imgs.length) return;
    const r = await chrome.storage.local.get(imgs.map((i) => KEY(i.dataset.ywSketch)));
    imgs.forEach((img) => {
      const rec = r[KEY(img.dataset.ywSketch)];
      img.dataset.ywDone = "1";
      if (!rec) { img.style.display = "none"; return; }
      img.src = rec.thumb || "";
      if (isWatch() && rec.v === vid()) {
        img.style.cursor = "pointer";
        img.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); open(rec.id); });
      }
    });
  }

  // ---------- wiring ----------
  const hooked = new WeakSet();
  function hookVideo() {
    const v = video();
    if (!v || hooked.has(v)) return;
    hooked.add(v);
    ["play", "playing", "seeked", "loadeddata", "emptied"].forEach((t) => v.addEventListener(t, place));
    v.addEventListener("pause", wake);
    v.addEventListener("timeupdate", onTime);
  }
  let lastHref = "";
  async function tick() {
    if (location.href === lastHref) { if (isWatch() && !document.hidden) { hookVideo(); place(); } return; }
    lastHref = location.href;
    if (ed && ed.rec.v !== vid()) close(true);
    if (!isWatch()) { mine = []; mineFor = null; if (H) { $(".tray")?.remove(); $(".card")?.remove(); place(); } return; }
    hookVideo();
    const before = mineFor;
    await refreshMine();
    if (before !== vid() && mine.length) { peekUntil = Date.now() + 6000; place(); setTimeout(place, 6100); }
    // A draft left by a reload or a crash: save it if Save was pressed, otherwise reopen it.
    const d = readDraft();
    if (d && d.rec && d.rec.v === vid() && Date.now() - d.at < 3 * 86400000 && !ed) {
      if (d.pending) {
        const text = (d.rec.text || "").trim();
        const rec = { ...d.rec, shapes: d.shapes, text, updated: Date.now() };
        try { await persist(rec, text || (rec.kind === "snap" ? "Snapshot" : "Frame sketch")); dropDraft(); toast(`Frame note saved at ${fmt(rec.t)}`); refreshMine(); }
        catch (e) { setTimeout(() => open(null, d), 600); }
      } else setTimeout(() => open(null, d), 600);
      return;
    }
    // Opened from Notes with ?ywsk=<id>: show that drawing straight away.
    const want = new URLSearchParams(location.search).get("ywsk");
    if (want && mine.some((r) => r.id === want)) {
      const v = video();
      const go = () => open(want);
      if (v && v.readyState >= 2) setTimeout(go, 400); else if (v) v.addEventListener("loadeddata", () => setTimeout(go, 400), { once: true }); else setTimeout(go, 1200);
    }
  }
  setInterval(tick, 700);
  document.addEventListener("yt-navigate-finish", tick);
  window.addEventListener("scroll", () => requestAnimationFrame(place), { passive: true });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local" || !ch.notes || !isWatch()) return;
    clearTimeout(tick.n); tick.n = setTimeout(refreshMine, 300);
  });
  // At most every 6 hours: sweep reads all of chrome.storage, frame images included.
  try { if (Date.now() - Number(localStorage.getItem("yw-sk-sweep") || 0) > 6 * 3600000) { localStorage.setItem("yw-sk-sweep", String(Date.now())); setTimeout(sweep, 15000); } } catch (e) { setTimeout(sweep, 15000); }
  tick();

  // ---------- actions (Cmd+K palette and shortcuts) ----------
  const actions = [
    { id: "sketch.draw", title: "Draw on this frame", section: "This video", icon: "note", scope: "watch", key: "b", keywords: "sketch pencil pen draw annotate frame snapshot screenshot whiteboard notes", run: () => open() },
    { id: "sketch.snap", title: "Snapshot this frame", section: "This video", icon: "eye", scope: "watch", key: "p", keywords: "screenshot capture snap picture frame save remember", run: () => quickSnap() },
    { id: "sketch.list", title: "Frame notes on this video", section: "This video", icon: "eye", scope: "watch", keywords: "sketches drawings snapshots annotations", when: () => mine.length > 0, run: () => { peekUntil = Date.now() + 8000; place(); openTray(); } }
  ];
  if (YW.commands && YW.commands.register) actions.forEach((a) => YW.commands.register(a));
  else document.addEventListener("keydown", (e) => {
    // No shortcut registry on this build: B opens the editor on the watch page.
    const t = (e.composedPath && e.composedPath()[0]) || e.target;
    const tag = (t && t.tagName || "").toLowerCase();
    if (ed || !isWatch() || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || tag === "input" || tag === "textarea" || (t && t.isContentEditable)) return;
    const k = (e.key || "").toLowerCase();
    if (k === "b") { e.preventDefault(); e.stopPropagation(); open(); }
    if (k === "p") { e.preventDefault(); e.stopPropagation(); quickSnap(); }
  }, true);

  // ---------- Settings > Notes & Snaps ----------
  YW.settingsRows = YW.settingsRows || {};
  YW.settingsRows.notes = YW.settingsRows.notes || [];
  YW.settingsRows.notes.push((el, settings) => {
    const sec = Number(settings.snapPreviewSec) || 2.5;
    const stamp = settings.snapStamp !== false;
    const seg = (key, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(cur) === String(v) ? "on" : ""}" data-yw-set="${key}" data-v="${v}">${l}</button>`).join("")}</div>`;
    el.insertAdjacentHTML("beforeend", `
      <div class="set-row"><div><b>Snap preview</b></div>${seg("snapPreviewSec", [[1.5, "1.5s"], [2.5, "2.5s"], [4, "4s"], [6, "6s"]], sec)}</div>
      <div class="set-row"><div><b>Timestamp on snaps</b></div>${seg("snapStamp", [["true", "On"], ["false", "Off"]], stamp)}</div>`);
    el.querySelectorAll("[data-yw-set]").forEach((btn) => btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const k = btn.dataset.ywSet, v = k === "snapStamp" ? btn.dataset.v === "true" : Number(btn.dataset.v);
      await store.update("settings", (st) => { st[k] = v; });
      btn.parentNode.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === btn));
    }));
  });

  // Every frame of a video in one clipboard write. The clipboard takes one image at a time, so it gets
  // a grid PNG (what chat apps paste) plus HTML with each frame as its own image (Docs, Notion, mail).
  // The write starts inside the click so the browser still counts it as a user action. Returns the count.
  async function copyAll(v) {
    const ready = (async () => {
      const recs = (await recsFor(v)).sort((a, b) => a.t - b.t);
      if (!recs.length) throw Object.assign(new Error("no frames"), { empty: true });
      const TW = 960, gap = 8;
      const tiles = [];
      for (const r of recs) tiles.push({ r, src: await flatten(r, TW), h: Math.round(TW * (r.h || 720) / (r.w || 1280)) });
      return { recs, tiles, TW, gap };
    })();
    const png = ready.then(async ({ tiles, TW, gap }) => {
      const cols = tiles.length === 1 ? 1 : tiles.length <= 4 ? 2 : 3, rows = Math.ceil(tiles.length / cols);
      const TH = Math.max(...tiles.map((x) => x.h));
      const cv = document.createElement("canvas");
      cv.width = cols * TW + (cols - 1) * gap; cv.height = rows * TH + (rows - 1) * gap;
      const c = cv.getContext("2d");
      c.fillStyle = "#0A0A0B"; c.fillRect(0, 0, cv.width, cv.height);
      for (let i = 0; i < tiles.length; i++) {
        const img = await loadImg(tiles[i].src); if (!img) continue;
        const x = (i % cols) * (TW + gap), y = Math.floor(i / cols) * (TH + gap) + Math.round((TH - tiles[i].h) / 2);
        c.drawImage(img, x, y, TW, tiles[i].h);
      }
      return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error("PNG encode failed"))), "image/png"));
    });
    const html = ready.then(({ recs, tiles }) => {
      const title = recs[0].title ? `<h3>${esc(recs[0].title)}</h3>` : "";
      const body = tiles.map(({ r, src }) => `<p><b>${fmt(r.t)}</b>${r.text ? " " + esc(r.text) : ""}</p><img src="${src}" width="640" alt="${fmt(r.t)}">`).join("");
      return new Blob([`<meta charset="utf-8">${title}${body}`], { type: "text/html" });
    });
    ready.catch(() => {}); png.catch(() => {}); html.catch(() => {});
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png, "text/html": html })]);
    } catch (e) {
      try { await ready; } catch (x) { if (x.empty) return 0; throw x; }
      throw e;
    }
    return (await ready).recs.length;
  }

  YW.sketch = { snap: quickSnap, open, hydrate, list: recsFor, get: getRec, copyAll, isOpen: () => !!ed };
})();
