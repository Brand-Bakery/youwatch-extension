// Step 3 of Shelves: find new titles from taste seeds. Runs on Rescan (weekly at most), never while browsing.
// Video search for movies and long courses, playlist search for series, albums and courses.
window.YW = window.YW || {};

YW.discover = (() => {
  // Search filter protobuf: field 2 {2: type, 3: duration}. type 1 video, 3 playlist. duration 2 = over 20 min.
  const params = (type, duration) => {
    const inner = [0x10, type];
    if (duration) inner.push(0x18, duration);
    return btoa(String.fromCharCode(0x12, inner.length, ...inner));
  };
  const toSec = (d) => !d || d === "LIVE" ? 0 : d.split(":").map(Number).reduce((a, b) => a * 60 + b, 0);

  async function searchPlaylists(q) { return YW.ingest._parse.playlists(await YW.yt.call("search", { query: q, params: params(3) })); }
  async function searchLong(q) { return YW.yt._parse.videos(await YW.yt.call("search", { query: q, params: params(1, 2) })); }

  // Returns how many new titles were stored. budget caps playlist fetches (one call each).
  async function run({ perSeed = 4, budget = 12, onProgress } = {}) {
    const { libdb, detect, taste } = YW;
    const profile = (await libdb.get("taste", "profile")) || await taste.refresh();
    const seeds = taste.seeds(profile);
    const have = new Set((await libdb.all("titles")).map((t) => t.id));
    const now = Date.now();
    const found = [];
    let fetched = 0, step = 0;
    const diag = [`seeds: ${JSON.stringify(seeds)}`];
    const total = Object.values(seeds).flat().length;

    // Movies and series come from library-free.js (free full movies + web series); keyword search here only feeds music and courses.
    delete seeds.movie; delete seeds.series;
    for (const [kind, qs] of Object.entries(seeds)) {
      for (const q of qs) {
        onProgress?.(++step, total, q);
        try {
          if (kind === "movie") {
            const res = await searchLong(q);
            diag.push(`"${q}": ${res.length} long videos`);
            for (const v of res.slice(0, perSeed * 2)) {
              const sec = toSec(v.duration);
              const id = "v:" + v.id;
              if (have.has(id)) continue;
              const verdict = detect.classify({ type: "video", id: v.id, title: v.title, channel: v.channel, sec });
              if (verdict?.kind !== "movie") { if (diag.length < 80) diag.push(`  skip "${v.title}" (${Math.round(sec / 60)} min)`); continue; }
              have.add(id);
              found.push({ id, kind: "movie", conf: verdict.conf, official: !!verdict.official, source: { type: "video", ytId: v.id, from: "discover", seed: q },
                title: v.title, ...detect.cleanTitle(v.title), channel: v.channel, itemCount: 1, totalSec: sec,
                art: { thumb: YW.thumb(v.id), source: "youtube" }, addedAt: now, refreshedAt: now });
            }
            continue;
          }
          const pres = await searchPlaylists(q);
          diag.push(`"${q}": ${pres.length} playlists`);
          for (const p of pres.slice(0, perSeed)) {
            const id = "pl:" + p.id;
            if (have.has(id) || fetched >= budget) continue;
            fetched++;
            const verdict = /^OLAK5uy_/.test(p.id) ? { kind: "album", conf: 1 } : null;
            let items = [];
            if (!verdict || kind === "album") {
              const r = await YW.yt.call("browse", { browseId: "VL" + p.id });
              items = YW.yt._parse.videos(r).map((v) => ({ ...v, sec: toSec(v.duration) }));
            }
            const v2 = verdict || detect.classify({ type: "playlist", id: p.id, title: p.title, channel: p.channel, items });
            if (!v2 || v2.kind !== kind) { diag.push(`  skip "${p.title}" as ${v2?.kind || "nothing"} (${items.length} items)`); continue; }
            have.add(id);
            found.push({ id, kind, conf: v2.conf, official: !!v2.official, source: { type: "playlist", ytId: p.id, from: "discover", seed: q },
              title: p.title, ...detect.cleanTitle(p.title), channel: p.channel, itemCount: items.length || p.count, totalSec: items.reduce((a, i) => a + i.sec, 0),
              art: { thumb: p.thumb || (items[0] ? YW.thumb(items[0].id) : ""), source: "youtube" }, addedAt: now, refreshedAt: now });
            if (items.length) await libdb.setItems(id, items);
          }
        } catch (e) { diag.push(`"${q}" failed: ${e.message}`); }
      }
    }
    found.forEach((t) => { t.fit = taste.score(t, profile); });
    await libdb.putMany("titles", found);
    diag.push(`kept ${found.length}`);
    await libdb.put("meta", { id: "discover", at: now, diag });
    return found.length;
  }

  return { run, _params: params };
})();
