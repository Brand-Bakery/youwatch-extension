// Shelves storage: one IndexedDB database on this machine. Nothing leaves the browser.
window.YW = window.YW || {};

YW.libdb = (() => {
  const NAME = "youwatch";
  const VERSION = 1;
  // titles:   { id, kind, source, title, year, lang, genres, channel, itemCount, totalSec, art, addedAt, refreshedAt }
  // items:    { titleId, index, videoId, title, sec }
  // taste:    { id: "profile", ... }
  // shelves:  { id, kind, label, reason, titleIds, builtAt }
  // progress: { titleId, lastIndex, watchedSec, at }
  // feedback: { titleId, verdict: "love" | "hide", at }
  // meta:     { id, ... }  e.g. { id: "ingest", at, counts }
  const SCHEMA = {
    titles: { keyPath: "id", indexes: { kind: "kind" } },
    items: { keyPath: ["titleId", "index"], indexes: { titleId: "titleId" } },
    taste: { keyPath: "id" },
    shelves: { keyPath: "id" },
    progress: { keyPath: "titleId" },
    feedback: { keyPath: "titleId" },
    meta: { keyPath: "id" }
  };

  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const [name, s] of Object.entries(SCHEMA)) {
          if (db.objectStoreNames.contains(name)) continue;
          const os = db.createObjectStore(name, { keyPath: s.keyPath });
          for (const [idx, path] of Object.entries(s.indexes || {})) os.createIndex(idx, path);
        }
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => { dbp = null; reject(r.error); };
    });
    return dbp;
  }

  const done = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  async function run(store, mode, fn) {
    const db = await open();
    const tx = db.transaction(store, mode);
    const out = fn(tx.objectStore(store));
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
    return out instanceof IDBRequest ? out.result : out;
  }

  // User-made records (progress, love/hide) live in chrome.storage.local so the folder backup syncs them.
  // Everything else is a rebuildable cache in IndexedDB.
  const KV = { progress: "libProgress", feedback: "libFeedback" };
  const kvAll = async (store) => (await chrome.storage.local.get(KV[store]))[KV[store]] || {};
  const kv = {
    get: async (store, key) => (await kvAll(store))[key],
    all: async (store) => Object.values(await kvAll(store)),
    put: async (store, v) => { const m = await kvAll(store); m[v.titleId] = v; await chrome.storage.local.set({ [KV[store]]: m }); },
    del: async (store, key) => { const m = await kvAll(store); delete m[key]; await chrome.storage.local.set({ [KV[store]]: m }); }
  };

  const api = {
    get: (store, key) => run(store, "readonly", (s) => s.get(key)),
    all: (store) => run(store, "readonly", (s) => s.getAll()),
    where: (store, index, value) => run(store, "readonly", (s) => s.index(index).getAll(value)),
    put: (store, value) => run(store, "readwrite", (s) => s.put(value)),
    putMany: (store, values) => run(store, "readwrite", (s) => { values.forEach((v) => s.put(v)); return values.length; }),
    del: (store, key) => run(store, "readwrite", (s) => s.delete(key)),
    // Replace a title's items in one go (episodes, tracks, lessons).
    async setItems(titleId, items) {
      const db = await open();
      const tx = db.transaction("items", "readwrite");
      const s = tx.objectStore("items");
      const old = await done(s.index("titleId").getAllKeys(titleId));
      old.forEach((k) => s.delete(k));
      items.forEach((it, i) => s.put({ titleId, index: i, videoId: it.id, title: it.title, sec: it.sec || 0 }));
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    },
    items: (titleId) => run("items", "readonly", (s) => s.index("titleId").getAll(titleId)),
    _open: open
  };
  for (const m of ["get", "all", "put", "del"]) { const idb = api[m]; api[m] = (store, ...a) => KV[store] ? kv[m](store, ...a) : idb(store, ...a); }
  return api;
})();
