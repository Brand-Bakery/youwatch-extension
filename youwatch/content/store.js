// Local state for YouWatch. Everything lives in chrome.storage.local on this machine.
window.YW = window.YW || {};

// Every mood a person can add. YW.MOODS holds the active ones in their order (settings.moodOrder).
// light: the home shows YouTube's own picks instead of asking for channels. cats: YouTube categories that fit.
YW.MOOD_LIBRARY = [
  { key: "learn", label: "Learn", icon: "learn", bg: "room", seeds: ["explained from scratch", "system design"] },
  { key: "entertainment", label: "Entertainment", icon: "film", bg: "room", seeds: [], light: true },
  { key: "timepass", label: "Time pass", icon: "coffee", bg: "room", seeds: [], light: true },
  { key: "lofi", label: "Lo-fi", icon: "headphones", bg: "rain", seeds: ["lofi hip hop radio live", "lofi study mix"] },
  { key: "chill", label: "Chill", icon: "moon", bg: "night", seeds: ["ambient music for focus", "rain sounds for sleep"] },
  { key: "code", label: "Coding", icon: "code", bg: "night", seeds: ["programming tutorial from scratch", "build a project step by step"], cats: ["Science & Technology", "Education"] },
  { key: "science", label: "Science", icon: "atom", bg: "room", seeds: ["science explained", "physics explained simply"], cats: ["Science & Technology", "Education"] },
  { key: "money", label: "Money", icon: "chart", bg: "room", seeds: ["personal finance india", "investing basics explained"], cats: ["Education", "News & Politics", "People & Blogs"] },
  { key: "news", label: "News", icon: "news", bg: "room", seeds: ["news explained"], cats: ["News & Politics"] },
  { key: "podcasts", label: "Podcasts", icon: "mic", bg: "night", seeds: ["long form podcast interview"], cats: ["People & Blogs", "Education", "Entertainment"] },
  { key: "docs", label: "Documentaries", icon: "tv", bg: "night", seeds: ["full documentary"], cats: ["Film & Animation", "Education", "Travel & Events"] },
  { key: "music", label: "Music", icon: "music", bg: "night", seeds: ["live session", "acoustic performance"], cats: ["Music"] },
  { key: "workout", label: "Workout", icon: "dumbbell", bg: "room", seeds: ["20 minute home workout", "mobility routine"], cats: ["Sports", "Howto & Style"] },
  { key: "cooking", label: "Cooking", icon: "utensils", bg: "room", seeds: ["easy dinner recipes", "indian home cooking"], cats: ["Howto & Style", "People & Blogs"] },
  { key: "travel", label: "Travel", icon: "globe", bg: "room", seeds: ["walking tour 4k", "travel documentary"], cats: ["Travel & Events"] },
  { key: "gaming", label: "Gaming", icon: "gamepad", bg: "night", seeds: [], light: true, cats: ["Gaming"] },
  { key: "comedy", label: "Comedy", icon: "smile", bg: "room", seeds: ["stand up comedy"], light: true, cats: ["Comedy", "Entertainment"] },
  { key: "art", label: "Design & Art", icon: "palette", bg: "room", seeds: ["design process", "drawing tutorial"], cats: ["Howto & Style", "Film & Animation", "Education"] },
  { key: "mindful", label: "Mindfulness", icon: "leaf", bg: "rain", seeds: ["guided meditation 10 minutes"], cats: ["Howto & Style", "People & Blogs"] },
  { key: "sleep", label: "Sleep", icon: "bed", bg: "night", seeds: ["sleep music", "rain sounds 10 hours"], cats: ["Music"] }
];
YW.MOOD_MAX = 6;
YW.MOOD_DEFAULT = ["learn", "entertainment", "timepass", "lofi", "chill"];
YW.MOODS = [];
// Fills YW.MOODS in place, so modules holding a reference to the array see the change.
YW.applyMoods = (order) => {
  const keys = (Array.isArray(order) && order.length ? order : YW.MOOD_DEFAULT).filter((k, i, a) => a.indexOf(k) === i);
  let list = keys.map((k) => YW.MOOD_LIBRARY.find((m) => m.key === k)).filter(Boolean).slice(0, YW.MOOD_MAX);
  if (!list.length) list = [YW.MOOD_LIBRARY[0]];
  YW.MOODS.splice(0, YW.MOODS.length, ...list);
  return YW.MOODS;
};
// Moods the person makes (settings.customMoods) join the library so every view treats them like built-in ones.
YW.MOOD_ICON = "target";
YW.addCustomMoods = (list) => {
  (Array.isArray(list) ? list : []).forEach((m) => {
    if (m && m.key && m.label && !YW.MOOD_LIBRARY.some((x) => x.key === m.key)) YW.MOOD_LIBRARY.push({ icon: YW.MOOD_ICON, bg: "room", seeds: [], ...m, custom: true });
  });
};
YW.applyMoods();
try { chrome.storage.local.get("settings").then((r) => { YW.addCustomMoods(r.settings && r.settings.customMoods); YW.applyMoods(r.settings && r.settings.moodOrder); }); } catch (e) { /* not in an extension page */ }

YW.DEFAULTS = {
  settings: {
    budgetMin: 90,
    redirectHome: true,
    moodOrder: YW.MOOD_DEFAULT.slice(),
    customMoods: [],    // [{ key, label, icon, bg }] made by the person
    pinnedCats: ["Education", "Science & Technology"], // YouTube categories pinned in the sidebar
    look: { layout: "full", nav: "side", backdrop: "mood", cinema: false, cineSize: 75, font: "system", fsMode: "native", autoPause: true, autoResume: false }, // layout: full | floating; backdrop: mood | room | rain | night | plain
    moods: {
      learn: { channels: [], seeds: ["explained from scratch", "system design"] },
      entertainment: { channels: [], seeds: [] },
      timepass: { channels: [], seeds: [] },
      lofi: { channels: [], seeds: ["lofi hip hop radio live", "lofi study mix"] },
      chill: { channels: [], seeds: ["ambient music for focus", "rain sounds"] }
    }
  },
  session: null,      // { mood, goal, minutes|null, startedAt, watchedSec, extraMin }
  usage: {},          // { "2026-11-01": { learn: sec, other: sec } }
  saves: [],          // [{ v: video, savedAt }]
  paths: [],          // [{ id, name, videos: [video], done: [videoId] }]
  notes: {},          // { videoId: { title, channel, updated, items: [{ t, text, at }] } }
  lastMood: "learn"
};

// In-memory copy of the keys read through YW.store, kept fresh by storage.onChanged (audit 2026-11-01).
// The watch page renders every second; without this each render crossed into the storage process 4-8 times.
const storeCache = new Map(), storeVer = new Map(), storePending = new Map(), storeDirty = new Set(), storeLocks = new Map();
const storeBump = (k) => storeVer.set(k, (storeVer.get(k) || 0) + 1);
try {
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local") return;
    for (const k in ch) {
      storeBump(k);
      if (!storeCache.has(k)) continue;
      if (storePending.get(k)) { storeDirty.add(k); continue; } // our own write is in flight: re-read once it lands
      try { storeCache.set(k, structuredClone(ch[k].newValue)); } catch (e) { storeCache.delete(k); }
    }
  });
} catch (e) { /* not in an extension page */ }

YW.store = {
  async get(key) {
    // After an extension reload, an old tab's script loses its context; fall back to the last known value, then defaults.
    let v;
    if (storeCache.has(key)) v = structuredClone(storeCache.get(key));
    else {
      let r = {};
      const ver = storeVer.get(key) || 0;
      try {
        if (chrome.runtime?.id) {
          r = await chrome.storage.local.get(key);
          if ((storeVer.get(key) || 0) === ver && !storePending.get(key)) storeCache.set(key, structuredClone(r[key]));
        }
      } catch (e) { YW.deadContext?.(); }
      v = r[key];
    }
    if (v === undefined) return structuredClone(YW.DEFAULTS[key]);
    if (key === "settings") {
      const st = deepMerge(structuredClone(YW.DEFAULTS.settings), v);
      YW.addCustomMoods(st.customMoods);
      YW.applyMoods(st.moodOrder);
      YW.MOODS.forEach((m) => { if (!st.moods[m.key]) st.moods[m.key] = { channels: [], seeds: [...(m.seeds || [])] }; });
      return st;
    }
    return v;
  },
  set(key, value) {
    storeBump(key);
    try { storeCache.set(key, structuredClone(value)); } catch (e) { storeCache.delete(key); }
    storePending.set(key, (storePending.get(key) || 0) + 1);
    const done = () => {
      const n = storePending.get(key) - 1;
      if (n > 0) { storePending.set(key, n); return; }
      storePending.delete(key);
      if (storeDirty.delete(key)) storeCache.delete(key);
    };
    let p;
    try { p = chrome.storage.local.set({ [key]: value }); } catch (e) { done(); YW.deadContext?.(); return Promise.resolve(); }
    return p.then(done, (e) => { done(); storeCache.delete(key); throw e; });
  },
  // Updates to one key run one after another, so two quick updates never overwrite each other. No-op updates skip the write.
  update(key, fn) {
    const run = (storeLocks.get(key) || Promise.resolve()).catch(() => {}).then(async () => {
      const v = await this.get(key);
      const before = JSON.stringify(v);
      const n = fn(v) ?? v;
      if (JSON.stringify(n) !== before) await this.set(key, n);
      return n;
    });
    storeLocks.set(key, run);
    return run;
  }
};

function deepMerge(base, extra) {
  for (const k of Object.keys(extra || {})) {
    if (extra[k] && typeof extra[k] === "object" && !Array.isArray(extra[k]) && base[k] && typeof base[k] === "object") deepMerge(base[k], extra[k]);
    else base[k] = extra[k];
  }
  return base;
}

YW.today = (d = new Date()) => d.toLocaleDateString("en-CA"); // YYYY-MM-DD in local time

YW.usedTodaySec = async () => {
  const u = await YW.store.get("usage");
  const t = u[YW.today()] || { learn: 0, other: 0 };
  return t.learn + t.other;
};

YW.sessionActive = (s) => {
  if (!s) return false;
  if (YW.today(new Date(s.startedAt)) !== YW.today()) return false;
  if (!s.minutes) return true; // "just browsing" lasts for the day
  return (s.watchedSec || 0) < (s.minutes + (s.extraMin || 0)) * 60;
};

YW.SAVE_DAYS = 14;
YW.saveDaysLeft = (s) => YW.SAVE_DAYS - Math.floor((Date.now() - s.savedAt) / 86400000);

YW.pruneSaves = () => YW.store.update("saves", (s) => s.filter((x) => YW.saveDaysLeft(x) > 0));

YW.BACKDROPS = [["mood", "Match mood"], ["room", "Living room"], ["rain", "Rainy window"], ["night", "Night desk"], ["plain", "Plain dark"]];
YW.backdropFor = (look, moodKey) => {
  const b = (look && look.backdrop) || "mood";
  if (b === "mood") return (YW.MOODS.find((m) => m.key === moodKey) || YW.MOODS[0]).bg;
  return b;
};

// App font. "system" is SF Pro on a Mac (the Apple TV look); the rest ship inside the extension.
YW.FONTS = [["system", "SF Pro (system)", '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif'],
  ["inter", "Inter", '"YW Inter", system-ui, sans-serif'], ["geist", "Geist", '"YW Geist", system-ui, sans-serif'],
  ["manrope", "Manrope", '"YW Manrope", system-ui, sans-serif'], ["plex", "IBM Plex Sans", '"YW Plex", system-ui, sans-serif']];
YW.applyFont = (key) => {
  const f = YW.FONTS.find((x) => x[0] === key) || YW.FONTS[0];
  if (YW.ui && YW.ui._fonts && YW.ui.font) YW.ui.font(f[0]); // bundled faces load on first use
  document.documentElement.style.setProperty("--yw-font", f[2]);
};
chrome.storage.onChanged.addListener((ch) => { if (ch.settings && ch.settings.newValue) YW.applyFont(ch.settings.newValue.look && ch.settings.newValue.look.font); });

YW.deadContext = () => {
  if (YW._dead) return; YW._dead = true;
  const b = document.createElement("button");
  b.textContent = "YouWatch updated. Reload tab";
  b.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;height:40px;padding:0 18px;border-radius:20px;border:1px solid rgba(255,255,255,.18);background:rgba(16,15,14,.85);color:#fff;font:500 14px -apple-system,system-ui,sans-serif;cursor:pointer;backdrop-filter:blur(30px)";
  b.onclick = () => location.reload();
  document.documentElement.appendChild(b);
};
window.addEventListener("unhandledrejection", (e) => { if (String(e.reason && e.reason.message || e.reason).includes("Extension context invalidated")) { e.preventDefault(); YW.deadContext(); } });
