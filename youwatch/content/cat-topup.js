// Category pages: top up from YouTube itself when your feed has too few videos in that category.
// Runs only when a category page is opened, at most 2 searches + 16 category checks, cached 6 hours per category.
window.YW = window.YW || {};

YW.catTop = (() => {
  const SEEDS = {
    "Education": ["explained", "lecture"], "Science & Technology": ["technology explained", "science documentary"],
    "Howto & Style": ["how to tutorial", "diy"], "News & Politics": ["news analysis", "news today"],
    "Nonprofits & Activism": ["social impact documentary", "nonprofit"], "Music": ["official music video", "new song"],
    "Film & Animation": ["short film", "animation short"], "Entertainment": ["talk show", "web series episode"],
    "Comedy": ["stand up comedy", "comedy sketch"], "Gaming": ["gameplay", "gaming highlights"],
    "Sports": ["match highlights", "sports analysis"], "People & Blogs": ["vlog", "podcast episode"],
    "Travel & Events": ["travel vlog", "travel guide"], "Pets & Animals": ["wildlife documentary", "cute animals"],
    "Autos & Vehicles": ["car review", "bike review"]
  };
  const TTL = 6 * 3600e3;

  async function get(cat, exclude = new Set(), want = 12) {
    const key = "catTop:" + cat;
    const hit = (await chrome.storage.local.get(key))[key];
    let list = hit && Date.now() - hit.at < TTL ? hit.v : null;
    if (!list) {
      const p = await YW.libdb?.get("taste", "profile").catch(() => null);
      const hi = (p?.langs?.hi || 0) >= 0.25;
      const seeds = (SEEDS[cat] || [cat]).map((s, i) => (hi && i === 0 ? s + " hindi" : s));
      const found = [];
      for (const q of seeds) {
        try { found.push(...(await YW.yt.search(q, { date: 4 }))); } catch (e) { /* skip */ }
      }
      const seen = new Set();
      const uniq = found.filter((v) => v.duration !== "LIVE" && !seen.has(v.id) && seen.add(v.id)).slice(0, 16);
      await YW.cats.of(uniq, 16); // YouTube's own category per video; also applies the user's hidden-channel rules
      list = uniq.filter((v) => v.cat === cat);
      await chrome.storage.local.set({ [key]: { at: Date.now(), v: list } });
    } else {
      await YW.cats.of(list, 0); // re-apply hide rules made since caching
      list = list.filter((v) => v.cat === cat);
    }
    return list.filter((v) => !exclude.has(v.id)).slice(0, want);
  }

  return { get };
})();
