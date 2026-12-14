// YouTube's own video categories (the same list creators pick from on upload).
// Each video's category comes from YouTube itself and is cached on this machine.
window.YW = window.YW || {};

YW.CATS = [
  { key: "Education", icon: "learn", moods: ["learn"] },
  { key: "Science & Technology", icon: "target", moods: ["learn"] },
  { key: "Howto & Style", icon: "leaf", moods: ["learn"] },
  { key: "News & Politics", icon: "note", moods: ["entertainment"] },
  { key: "Nonprofits & Activism", icon: "share", moods: ["learn"] },
  { key: "Music", icon: "headphones", moods: ["lofi", "chill"] },
  { key: "Film & Animation", icon: "film", moods: ["entertainment"] },
  { key: "Entertainment", icon: "tv", moods: ["entertainment", "timepass"] },
  { key: "Comedy", icon: "coffee", moods: ["entertainment", "timepass"] },
  { key: "Gaming", icon: "play", moods: ["entertainment", "timepass"] },
  { key: "Sports", icon: "target", moods: ["entertainment", "timepass"] },
  { key: "People & Blogs", icon: "coffee", moods: ["timepass"] },
  { key: "Travel & Events", icon: "moon", moods: ["chill", "timepass"] },
  { key: "Pets & Animals", icon: "leaf", moods: ["chill", "timepass"] },
  { key: "Autos & Vehicles", icon: "route", moods: ["timepass"] }
];

YW.cats = (() => {
  const mem = new Map();
  let loaded = null;
  const MAX = 4000;

  async function load() {
    if (!loaded) loaded = chrome.storage.local.get("cats").then((r) => { Object.entries(r.cats || {}).forEach(([k, v]) => mem.set(k, v)); });
    return loaded;
  }

  let saveTimer = null;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      let entries = [...mem.entries()];
      if (entries.length > MAX) entries = entries.slice(entries.length - MAX);
      chrome.storage.local.set({ cats: Object.fromEntries(entries) });
    }, 400);
  }

  // Look up categories for a list of videos. Unknown ones are fetched 4 at a time.
  async function of(list, limit = 48) {
    await load();
    const missing = list.map((v) => v.id).filter((id) => !mem.has(id)).slice(0, limit);
    let i = 0;
    async function worker() {
      while (i < missing.length) {
        const id = missing[i++];
        try { mem.set(id, (await YW.yt.category(id)) || "Other"); } catch (e) { /* skip, retry next time */ }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (missing.length) persist();
    const { catHide = {} } = await chrome.storage.local.get("catHide");
    list.forEach((v) => { if (mem.has(v.id)) v.cat = sane(v, mem.get(v.id), catHide); });
    return list;
  }

  // The category is whatever the uploader picked, and re-upload channels often pick Music for
  // anything. A small sanity layer catches the obvious cases; the rest the user hides per channel.
  const EPISODE = /\b(cap[ií]tulo|episod(e|io)|ep\.?\s?\d+|parte\s?\d+|part\s?\d+|temporada|season\s?\d+|full movie|pel[ií]cula|webseries|web series|serial)\b/i;
  const MUSICY = /\b(song|songs|music|mix|jukebox|album|lyric|lyrics|audio|official video|visualizer|lo-?fi|remix|cover|live|concert|nonstop|playlist|ost|bgm)\b/i;
  function sane(v, cat, hide) {
    const ch = v.channelId || v.channel;
    if (ch && hide[cat] && hide[cat].includes(ch)) return "Hidden";
    if (cat !== "Music") return cat;
    const t = v.title || "";
    const mins = v.duration ? v.duration.split(":").map(Number).reduce((a, b) => a * 60 + b, 0) / 60 : 0;
    if (EPISODE.test(t) && !MUSICY.test(t)) return "Entertainment";
    if (mins > 20 && !MUSICY.test(t)) return "Entertainment";
    return cat;
  }
  async function hideChannel(cat, ch) {
    const { catHide = {} } = await chrome.storage.local.get("catHide");
    catHide[cat] = [...new Set([...(catHide[cat] || []), ch])];
    await chrome.storage.local.set({ catHide });
  }

  const forMood = (mood) => {
    const own = YW.CATS.filter((c) => c.moods.includes(mood)).map((c) => c.key);
    const m = (YW.MOOD_LIBRARY || []).find((x) => x.key === mood);
    return [...new Set([...own, ...((m && m.cats) || [])])];
  };
  const meta = (key) => YW.CATS.find((c) => c.key === key) || { key, icon: "film", moods: [] };
  return { of, forMood, meta, hideChannel };
})();
