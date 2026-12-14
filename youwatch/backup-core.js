// YouWatch folder sync. chrome.storage.local is the live store; the folder holds youwatch-data.json and frames/<id>.json.
// Every record carries a change time (kept in this extension's IndexedDB, not in chrome.storage),
// so a sync merges record by record and the newest edit wins. Deletions are kept as tombstones.
var YWB = (() => {
  const FILE = "youwatch-data.json";
  const DIR = "backups";
  const KEEP_DAYS = 7;
  // Frame notes ("sketch:<id>" records, each with its JPEG) are kept one file per note in frames/, so the main file
  // stays small and an image is written once, not on every sync. backups/ still holds complete daily copies.
  const FRAMES = "frames";
  const FRAME = /^sketch:([\w-]{1,80})$/;
  const BACKUP_GAP = 3600000; // a complete copy goes to backups/ at most once an hour
  const TOMB_MS = 90 * 86400000;
  // Caches rebuild themselves. backupStatus describes the sync itself.
  const SKIP = new Set(["feed", "ytcfg", "cats", "premium", "chans", "backupStatus", "ywErrors", "updateInfo"]);
  // How each key splits into records. Unlisted plain objects split by their own keys; anything else is one record.
  const ARR = { saves: (x) => x && x.v && x.v.id, paths: (x) => x && x.id };
  // API keys never leave chrome.storage.local: not in youwatch-data.json, not in backups/, never pulled or deleted by a sync.
  // Top-level keys like tmdbKey / anthropicKey / openaiApiKey / ...Token / ...Secret, and the same names inside settings.
  const SECRET = /^(api_?key|token|secret)$|(Key|Token|Secret|Password)$/;
  const skip = (k) => SKIP.has(k) || SECRET.test(k);
  const NESTED = ["settings"];
  // Copy of v without secret fields one level down (settings.anthropicKey and the like).
  function strip(key, v) {
    if (!NESTED.includes(key) || !v || typeof v !== "object" || Array.isArray(v)) return v;
    if (!Object.keys(v).some((f) => SECRET.test(f))) return v;
    const o = {};
    for (const [f, x] of Object.entries(v)) if (!SECRET.test(f)) o[f] = x;
    return o;
  }
  // Puts local secret fields back on a merged value before it's written to chrome.storage, so a restore never wipes them.
  function keepSecrets(key, merged, local) {
    if (!NESTED.includes(key) || !local || typeof local !== "object" || !merged || typeof merged !== "object" || Array.isArray(merged)) return merged;
    const o = { ...merged };
    for (const [f, x] of Object.entries(local)) if (SECRET.test(f)) o[f] = x;
    return o;
  }
  // Removes secrets from a parsed file's data (and meta). Returns true when something was removed.
  function scrub(j) {
    let hit = false;
    for (const part of [j.data, j.meta]) {
      if (!part || typeof part !== "object") continue;
      for (const k of Object.keys(part)) {
        if (SECRET.test(k)) { delete part[k]; hit = true; continue; }
        if (NESTED.includes(k) && part[k] && typeof part[k] === "object") {
          for (const f of Object.keys(part[k])) if (SECRET.test(f)) { delete part[k][f]; hit = true; }
        }
      }
    }
    return hit;
  }

  // ---------- extension IndexedDB: folder handle + change times ----------
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((ok, bad) => {
      const r = indexedDB.open("yw-backup", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => { dbp = null; bad(r.error); };
    });
    return dbp;
  }
  async function kv(mode, fn) {
    const d = await db();
    return new Promise((ok, bad) => {
      const tx = d.transaction("kv", mode);
      const req = fn(tx.objectStore("kv"));
      tx.oncomplete = () => ok(req && req.result);
      tx.onerror = () => bad(tx.error);
    });
  }
  const getDir = () => kv("readonly", (s) => s.get("dir"));
  const setDir = (h) => kv("readwrite", (s) => s.put(h, "dir"));
  const clearDir = () => kv("readwrite", (s) => s.delete("dir"));
  const getMeta = async () => (await kv("readonly", (s) => s.get("meta"))) || {};
  const setMeta = (m) => kv("readwrite", (s) => s.put(m, "meta"));

  async function permission(h, ask) {
    const o = { mode: "readwrite" };
    if ((await h.queryPermission(o)) === "granted") return "granted";
    return ask ? h.requestPermission(o) : "prompt";
  }
  const setStatus = (st) => chrome.storage.local.set({ backupStatus: { ...st, checked: Date.now() } });

  // ---------- records ----------
  const J = (v) => JSON.stringify(v);
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  function split(key, v) {
    const recs = new Map();
    if (v === undefined) return recs;
    if (ARR[key] && !Array.isArray(v)) return recs;
    if (ARR[key]) { v.forEach((x) => { const id = ARR[key](x); recs.set(id == null ? "~" + J(x) : String(id), x); }); return recs; }
    if (isObj(v) && !ARR[key]) { for (const [k, x] of Object.entries(v)) recs.set(k, x); return recs; }
    recs.set("*", v);
    return recs;
  }
  // recs arrive in merge order: local order first, then records only the folder had.
  function join(key, recs, hint) {
    if (ARR[key]) {
      const out = [...recs.values()];
      if (key === "saves") out.sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
      return out;
    }
    if (recs.has("*")) return recs.get("*");
    return recs.size || hint.isObj ? Object.fromEntries(recs) : undefined;
  }

  // Stamps the records that changed between two values of one key.
  function track(meta, key, oldV, newV, now) {
    if (skip(key)) return false;
    const a = split(key, strip(key, oldV)), b = split(key, strip(key, newV)), m = (meta[key] = meta[key] || {});
    let hit = false;
    for (const r of new Set([...a.keys(), ...b.keys()])) {
      if (!b.has(r)) { m[r] = { t: now, del: 1 }; hit = true; }
      else if (!a.has(r) || J(a.get(r)) !== J(b.get(r))) { m[r] = { t: now }; hit = true; }
    }
    return hit;
  }

  // Record-by-record merge. Newer stamp wins; on a tie the side that has the record keeps it.
  function merge(L, R) {
    const data = {}, meta = {}, now = Date.now();
    const keys = new Set([...Object.keys(L.data), ...Object.keys(R.data), ...Object.keys(L.meta), ...Object.keys(R.meta)]);
    for (const key of keys) {
      if (skip(key)) continue;
      const lr = split(key, L.data[key]), rr = split(key, R.data[key]);
      const lm = L.meta[key] || {}, rm = R.meta[key] || {};
      const out = new Map(), om = {};
      const order = [...lr.keys(), ...[...rr.keys()].filter((r) => !lr.has(r))];
      for (const r of new Set([...order, ...Object.keys(lm), ...Object.keys(rm)])) {
        if (NESTED.includes(key) && SECRET.test(r)) continue;
        const a = lm[r] || { t: 0 }, b = rm[r] || { t: 0 };
        const remote = b.t > a.t || (b.t === a.t && !lr.has(r) && !a.del);
        const has = remote ? rr.has(r) : lr.has(r), m = remote ? b : a;
        if (m.del) { if (now - m.t < TOMB_MS) om[r] = m; continue; }
        if (!has) continue;
        out.set(r, remote ? rr.get(r) : lr.get(r));
        if (m.t) om[r] = { t: m.t };
      }
      const hint = { isObj: isObj(L.data[key]) || isObj(R.data[key]) };
      const v = join(key, out, hint);
      // A frame note whose every field was deleted is gone, not an empty record.
      if (v !== undefined && !(FRAME.test(key) && isObj(v) && !Object.keys(v).length)) data[key] = v;
      if (Object.keys(om).length) meta[key] = om;
    }
    return { data, meta };
  }

  // ---------- folder ----------
  async function writeFile(dir, name, text) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); // temp file, swapped in on close
    await w.write(text);
    await w.close();
  }
  // frames/<id>.json files as { key: text of the record }. A file that exists but can't be read stops the sync
  // (nothing is written or deleted on a half-read folder). A file that isn't a frame record is left alone and skipped.
  async function readFrames(dir) {
    const out = new Map();
    let sub;
    try { sub = await dir.getDirectoryHandle(FRAMES); } catch (e) { return out; } // no frames yet
    for await (const [name, h] of sub.entries()) {
      if (h.kind !== "file" || !/^[\w-]{1,80}\.json$/.test(name)) continue;
      const text = await (await h.getFile()).text(); // throws when the file can't be read: the sync stops here
      try {
        const j = JSON.parse(text), key = "sketch:" + name.slice(0, -5);
        if (j && j.app === "YouWatch" && j.kind === "frame" && j.key === key && isObj(j.rec)) out.set(key, J(j.rec));
      } catch (e) { /* not a frame file */ }
    }
    return out;
  }
  // The folder as one { data, meta }: the main file plus every frame file. A record still inside the main file
  // (written before frames/ existed) wins over a file of the same name and is moved out on the next write.
  async function readFolder(dir) {
    let main = null;
    try {
      const j = JSON.parse(await (await (await dir.getFileHandle(FILE)).getFile()).text());
      if (j && j.app === "YouWatch" && j.data) { const dirty = scrub(j); main = { data: j.data, meta: j.meta || {}, savedAt: j.savedAt, dirty }; }
    } catch (e) { /* nothing there yet */ }
    const frames = await readFrames(dir);
    if (!main && !frames.size) return null;
    const r = main || { data: {}, meta: {}, savedAt: 0, dirty: true };
    r.inline = Object.keys(r.data).some((k) => FRAME.test(k));
    r.frames = frames;
    for (const [k, text] of frames) if (!(k in r.data)) r.data[k] = JSON.parse(text);
    return r;
  }
  async function localData() {
    const all = await chrome.storage.local.get(null);
    for (const k of Object.keys(all)) { if (skip(k)) delete all[k]; else all[k] = strip(k, all[k]); }
    return all;
  }

  function summary(data) {
    const d = data || {};
    return {
      notes: Object.keys(d.notes || {}).length,
      paths: (d.paths || []).length,
      saves: (d.saves || []).length,
      channels: d.settings && d.settings.moods ? Object.values(d.settings.moods).reduce((n, m) => n + ((m && m.channels) || []).length, 0) : 0
    };
  }

  // Older files in backups/ were written before keys were excluded. Cleaned once per folder.
  async function scrubBackups(dir) {
    try {
      if ((await kv("readonly", (s) => s.get("scrubbed"))) === dir.name + ":2") return;
      const sub = await dir.getDirectoryHandle(DIR, { create: true });
      for await (const [name, h] of sub.entries()) {
        if (h.kind !== "file" || !/\.json$/.test(name)) continue;
        let j;
        try { j = JSON.parse(await (await h.getFile()).text()); } catch (e) { continue; }
        if (j && typeof j === "object" && scrub(j)) await writeFile(sub, name, J(j));
      }
      await kv("readwrite", (s) => s.put(dir.name + ":2", "scrubbed"));
    } catch (e) { /* try again next sync */ }
  }

  // One sync: read the folder, merge with local, write back whichever side is behind.
  // `applying` lets the change tracker ignore the writes this makes to chrome.storage.
  const applying = new Map();
  async function sync(dir, { first } = {}) {
    dir = dir || (await getDir());
    if (!dir) { await setStatus({ state: "none" }); return { state: "none" }; }
    if ((await permission(dir, false)) !== "granted") { await setStatus({ state: "permission", folder: dir.name }); return { state: "permission" }; }
    const remote = await readFolder(dir);
    const rawLocal = await chrome.storage.local.get(NESTED);
    let L = { data: await localData(), meta: await getMeta() };
    let R = remote || { data: {}, meta: {} };
    if (first && remote) {
      // Connecting a folder that already has data, e.g. after a reinstall. Fresh-install defaults carry new
      // stamps, so local stamps are dropped and the folder wins every record both sides have.
      // Both sides are copied to backups/ first.
      const sub = await dir.getDirectoryHandle(DIR, { create: true }), ts = Date.now();
      await writeFile(sub, `before-first-sync-folder-${ts}.json`, J({ app: "YouWatch", data: remote.data, meta: remote.meta, savedAt: remote.savedAt }));
      await writeFile(sub, `before-first-sync-local-${ts}.json`, J({ app: "YouWatch", ...L }));
      const rm = {};
      for (const k of Object.keys(R.data)) { rm[k] = { ...(R.meta[k] || {}) }; for (const r of split(k, R.data[k]).keys()) rm[k][r] = { t: Math.max(1, (rm[k][r] && rm[k][r].t) || 0) }; }
      L = { data: L.data, meta: {} };
      R = { data: R.data, meta: rm };
    }
    const M = merge(L, R);
    // Pull: only keys whose merged value differs from local.
    const set = {}, del = [];
    for (const k of new Set([...Object.keys(L.data), ...Object.keys(M.data)])) {
      if (J(L.data[k]) === J(M.data[k])) continue;
      if (M.data[k] === undefined) del.push(k); else { set[k] = keepSecrets(k, M.data[k], rawLocal[k]); applying.set(k, J(set[k])); }
    }
    if (Object.keys(set).length) await chrome.storage.local.set(set);
    if (del.length) { del.forEach((k) => applying.set(k, "∅")); await chrome.storage.local.remove(del); }
    await setMeta(M.meta);
    // Push: write only what is behind. Order matters for an interrupted sync: frame files first, then the main
    // file that describes them, then removal of files whose note is gone. A stop at any point leaves a folder the
    // next sync reads correctly (an extra frame file is adopted or removed, never a missing one trusted).
    let at = remote && remote.savedAt;
    const had = (remote && remote.frames) || new Map();
    const main = {}, frames = new Map();
    for (const [k, v] of Object.entries(M.data)) { if (FRAME.test(k) && isObj(v)) frames.set(k, J(v)); else main[k] = v; }
    const rmain = {};
    if (remote) for (const [k, v] of Object.entries(remote.data)) if (!had.has(k) || remote.inline) rmain[k] = v;
    const fname = (k) => FRAME.exec(k)[1] + ".json";
    const put = [...frames.keys()].filter((k) => had.get(k) !== frames.get(k));
    const gone = [...had.keys()].filter((k) => !frames.has(k));
    const mainBehind = !remote || remote.dirty || remote.inline || J(rmain) !== J(main) || J(remote.meta) !== J(M.meta);
    if (put.length || gone.length || mainBehind) {
      at = Date.now();
      const v = chrome.runtime.getManifest().version;
      if (put.length || gone.length) {
        const fsub = await dir.getDirectoryHandle(FRAMES, { create: true });
        for (const k of put) await writeFile(fsub, fname(k), J({ app: "YouWatch", kind: "frame", key: k, savedAt: at, rec: M.data[k] }));
        if (mainBehind) await writeFile(dir, FILE, J({ app: "YouWatch", format: 3, version: v, savedAt: at, data: main, meta: M.meta }));
        for (const k of gone) await fsub.removeEntry(fname(k)).catch(() => {});
      } else await writeFile(dir, FILE, J({ app: "YouWatch", format: 3, version: v, savedAt: at, data: main, meta: M.meta }));
      // backups/: one complete copy per day (frames included), refreshed at most once an hour.
      const sub = await dir.getDirectoryHandle(DIR, { create: true });
      const day = `youwatch-${new Date().toLocaleDateString("en-CA")}.json`;
      const last = (await kv("readonly", (s) => s.get("bkAt"))) || {};
      if (last.day !== day || at - (last.at || 0) >= BACKUP_GAP) {
        await writeFile(sub, day, J({ app: "YouWatch", format: 2, version: v, savedAt: at, data: M.data, meta: M.meta }));
        await kv("readwrite", (s) => s.put({ day, at }, "bkAt"));
        const old = [];
        for await (const [name] of sub.entries()) if (/^youwatch-\d{4}-\d{2}-\d{2}\.json$/.test(name)) old.push(name);
        old.sort().reverse().slice(KEEP_DAYS).forEach((n) => sub.removeEntry(n).catch(() => {}));
      }
    }
    await scrubBackups(dir);
    const pulled = Object.keys(set).length + del.length;
    await setStatus({ state: "ok", folder: dir.name, at, synced: Date.now(), pulled, ...summary(M.data) });
    return { state: "ok", pulled, at };
  }

  return { FILE, SKIP, getDir, setDir, clearDir, getMeta, setMeta, permission, setStatus, track, merge, readFolder, summary, strip, scrub, keepSecrets, sync, applying };
})();
