// Step 2 of Shelves: a local taste profile from what you watch, like and subscribe to.
// Stored in IndexedDB taste/"profile". Nothing leaves the browser.
(function (root) {
  const STOP = new Set("the a an and or of in on to for with by is are be at from this that it you your my me i we our how what why when full video official new hd 4k part ep episode season vs live latest best top explained interview tutorial guide course lecture class tips hindi english movie film song songs ki ka ke ko se hai mein aur".split(" "));
  const toSec = (d) => !d || d === "LIVE" ? 0 : String(d).split(":").map(Number).reduce((a, b) => a * 60 + b, 0);

  function lang(title) {
    if (/[ऀ-ॿ]/.test(title)) return "hi";
    if (/[஀-௿]/.test(title)) return "ta";
    if (/[ఀ-౿]/.test(title)) return "te";
    if (/\bhindi\b/i.test(title)) return "hi";
    if (/\b(tamil)\b/i.test(title)) return "ta";
    if (/\b(telugu)\b/i.test(title)) return "te";
    return "en";
  }

  // Pure scoring so it can be tested in node.
  // input: { history: [video], liked: [video], subs: [{id,name}], feedback: [{titleId, verdict}], titles: [title] }
  function build({ history = [], liked = [], subs = [], feedback = [], titles = [] }) {
    const ch = {}, cat = {}, words = {}, learnWords = {}, langs = {};
    const LEARN = new Set(["Education", "Science & Technology", "Howto & Style"]);
    const add = (o, k, w) => { if (k) o[k] = (o[k] || 0) + w; };
    const n = history.length;
    history.forEach((v, i) => {
      const recency = 1 - (i / Math.max(1, n)) * 0.6;          // newest first, oldest still counts 40%
      const done = v.progress ? 0.5 + v.progress / 2 : 0.75;   // finished videos count more
      const w = recency * done;
      add(ch, v.channel, w); add(cat, v.cat, w); add(langs, lang(v.title || ""), w);
      const toks = ((v.title || "").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((t) => !STOP.has(t));
      toks.forEach((t, j) => {
        add(words, t, w * 0.3);
        if (LEARN.has(v.cat)) { add(learnWords, t, w * 0.3); if (toks[j + 1]) add(learnWords, t + " " + toks[j + 1], w * 0.4); }
      });
    });
    liked.forEach((v) => { add(ch, v.channel, 1.5); add(cat, v.cat, 1.5); add(langs, lang(v.title || ""), 1); });
    subs.forEach((s) => add(ch, s.name, 0.6));
    const byId = new Map(titles.map((t) => [t.id, t]));
    feedback.forEach((f) => { const t = byId.get(f.titleId); if (t) add(ch, t.channel, f.verdict === "love" ? 3 : -4); });

    const norm = (o, k = 40) => {
      const e = Object.entries(o).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, k);
      const max = e[0]?.[1] || 1;
      return Object.fromEntries(e.map(([key, v]) => [key, +(v / max).toFixed(3)]));
    };
    const lens = history.map((v) => toSec(v.duration)).filter(Boolean).sort((a, b) => a - b);
    const langTotal = Object.values(langs).reduce((a, b) => a + b, 0) || 1;
    return {
      id: "profile",
      channels: norm(ch, 60),
      cats: norm(cat, 15),
      words: norm(words, 30),
      learnWords: norm(learnWords, 20),
      langs: Object.fromEntries(Object.entries(langs).map(([k, v]) => [k, +(v / langTotal).toFixed(2)])),
      medianSec: lens.length ? lens[lens.length >> 1] : 0,
      hidden: feedback.filter((f) => f.verdict === "hide").map((f) => f.titleId),
      updatedAt: Date.now()
    };
  }

  // How well a title fits the profile, 0..1. Used to rank shelves and discovery results.
  function score(t, p) {
    if (p.hidden?.includes(t.id)) return 0;
    const c = p.channels[t.channel] || 0;
    const words = (t.title || "").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
    const w = Math.min(1, words.reduce((a, x) => a + (p.words[x] || 0), 0));
    const l = p.langs[lang(t.title || "")] || 0.05;
    return +(0.45 * c + 0.25 * w + 0.15 * l + 0.15 * (t.conf || 0.5) + (t.official ? 0.05 : 0)).toFixed(3);
  }

  // Search seeds per shelf, from the strongest signals. Step 3 runs these.
  function seeds(p) {
    const hi = (p.langs.hi || 0) >= 0.25;
    const keys = Object.keys(p.learnWords || {});
    const pairs = keys.filter((k) => k.includes(" "));
    const topWords = [...pairs, ...keys.filter((k) => !pairs.some((pp) => pp.includes(k)))].slice(0, 4);
    const learn = (p.cats["Education"] || 0) + (p.cats["Science & Technology"] || 0) > 0.3;
    return {
      movie: [hi ? "hindi full movie" : "full movie", ...(p.cats["Comedy"] > 0.3 ? [hi ? "hindi comedy full movie" : "comedy full movie"] : [])],
      series: [hi ? "hindi web series all episodes" : "web series all episodes", ...(p.cats["Comedy"] > 0.3 ? ["comedy web series"] : [])],
      album: Object.keys(p.channels).filter((c) => / - topic$/i.test(c)).slice(0, 4).map((c) => c.replace(/ - topic$/i, "") + " album"),
      course: learn ? topWords.map((w) => `${w} full course`) : []
    };
  }

  const api = { build, score, seeds, lang };
  root.YW = root.YW || {};
  root.YW.taste = api;
  if (typeof module !== "undefined") module.exports = api;

  // Browser-only: gather signals and save the profile.
  if (typeof window !== "undefined") {
    api.refresh = async () => {
      const yt = YW.yt;
      const [history, liked, subs, feedback, titles] = await Promise.all([
        yt.history().catch(() => []),
        yt.call ? yt.call("browse", { browseId: "VLLL" }).then(yt._parse.videos).catch(() => []) : [],
        yt.subscribedChannels().catch(() => []),
        YW.libdb.all("feedback"), YW.libdb.all("titles")
      ]);
      if (YW.cats) await YW.cats.of(history.slice(0, 30), 30);
      const p = build({ history, liked, subs, feedback, titles });
      await YW.libdb.put("taste", p);
      return p;
    };
  }
})(typeof window !== "undefined" ? window : globalThis);
