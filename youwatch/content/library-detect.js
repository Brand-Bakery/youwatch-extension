// Decides what a playlist or long video is: movie, series, album or course. Pure rules, no network.
// Anything the rules can't place returns null and is left out (or sent to a cheap AI tag later).
(function (root) {
  const RX = {
    episode: /\b(ep(isode)?\.?\s*-?\s*\d+|e\d{1,3}\b|s\d{1,2}\s*[-:.]?\s*e\d{1,3}|season\s*\d+|chapter\s*\d+|finale)\b/i,
    lesson: /\b(lecture|lec|lesson|module|class|tutorial|day|part|video|unit|week)\s*[-#:.]?\s*\d+/i,
    course: /\b(full course|crash course|course|bootcamp|lectures?|nptel|syllabus|masterclass|playlist for beginners|from scratch|tutorial series)\b/i,
    movie: /(full\s*(?:hindi|english|tamil|telugu|malayalam|kannada|bengali|marathi|punjabi|bhojpuri|gujarati|hd|dubbed|\s)*\s*(?:movie|film)|feature\s*film|पूरी\s*फिल्म|फुल\s*मूवी|hd\s*movie)/i,
    year: /\b(19[4-9]\d|20[0-3]\d)\b/,
    notMovie: /\b(trailer|teaser|promo|review|reaction|explained|ending|scene|scenes|clip|clips|jukebox|songs?|audio|making of|behind the scenes|spoof|roast|podcast|live stream|highlights|compilation|best of|recap)\b/i,
    series: /\b(web\s*series|season|series|episodes?|ep\s*\d)\b/i,
    music: /\b(album|ep|ost|soundtrack|jukebox|songs|playlist|mix|hits|lofi|lo-fi)\b/i
  };

  // Known official uploaders ranked higher in catalog matches; lowercased channel names.
  const ALLOW = {
    movie: ["goldmines", "goldmines bollywood", "goldmines movies", "shemaroo", "shemaroo movies", "shemaroome", "rajshri", "ultra movie parlour", "ultra bollywood", "pen movies", "venus movies", "b4u movies", "zee5", "sony liv", "youtube movies", "rajshri movies", "eros now", "t-series", "wynk movies", "shemaroo filmigaane"],
    series: ["the viral fever", "tvf", "tvf play", "tvf qtiyapa", "tvf girliyapa", "girliyapa", "the timeliners", "dice media", "filtercopy", "pocket aces", "gutargoo", "alright!", "hasley india", "jio studios", "tvf bachelors", "the screen patti", "scoopwhoop", "eros now", "zee5", "sony liv", "mx player", "amazon minitv", "ullu"].filter((c) => c !== "ullu"),
    course: ["nptel", "nptel-noc iitm", "freecodecamp.org", "mit opencourseware", "khan academy", "apna college", "cs50", "stanford online", "harvard university", "gate smashers", "abdul bari", "neso academy", "codewithharry", "3blue1brown", "crashcourse", "kunal kushwaha", "striver", "take u forward", "physics wallah", "unacademy", "jenny's lectures cs it", "traversy media", "fireship", "the coding train"]
  };

  const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
  const inAllow = (kind, channel) => ALLOW[kind].includes(norm(channel));
  const share = (items, rx) => items.length ? items.filter((it) => rx.test(it.title || "")).length / items.length : 0;
  function median(nums) {
    const a = nums.filter((n) => n > 0).sort((x, y) => x - y);
    if (!a.length) return 0;
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  // entry: { type: "playlist" | "video", id, title, channel, verified, items: [{ title, sec, cat }], sec, cat }
  function classify(e) {
    const title = e.title || "";
    if (e.type === "playlist") {
      if (/^OLAK5uy_/.test(e.id)) return { kind: "album", conf: 1, why: "official album" };
      if (/ - topic$/i.test(e.channel || "")) return { kind: "album", conf: 0.9, why: "artist topic channel" };
      const items = e.items || [];
      if (items.length < 3) return null;
      const med = median(items.map((i) => i.sec)) / 60; // minutes
      const ep = share(items, RX.episode);
      const ls = share(items, RX.lesson);
      const musicShare = items.filter((i) => i.cat === "Music").length / items.length;
      const courseish = RX.course.test(title) || inAllow("course", e.channel) || ls >= 0.5;
      if (courseish && med >= 3 && !RX.series.test(title)) return { kind: "course", conf: inAllow("course", e.channel) ? 0.95 : 0.75, why: "lessons" };
      if ((ep >= 0.5 || RX.series.test(title)) && med >= 5 && med <= 75) {
        const official = inAllow("series", e.channel) || e.verified;
        return { kind: "series", conf: (ep >= 0.7 ? 0.8 : 0.6) + (official ? 0.15 : 0), official, why: "episodes" };
      }
      if (musicShare >= 0.7 && med >= 1.5 && med <= 10) return { kind: "album", conf: 0.7, why: "music playlist" };
      return null;
    }
    // single long video
    const min = (e.sec || 0) / 60;
    if (RX.notMovie.test(title)) return null;
    if (min >= 70 && (RX.movie.test(title) || (RX.year.test(title) && e.cat === "Film & Animation"))) {
      const official = inAllow("movie", e.channel) || e.verified;
      return { kind: "movie", conf: official ? 0.9 : 0.7, official, why: "full movie" };
    }
    if (min >= 120 && (RX.course.test(title) || inAllow("course", e.channel))) return { kind: "course", conf: 0.8, why: "long course video" };
    return null;
  }

  // "Hera Pheri (2000) Full Hindi Movie | Akshay Kumar | HD" -> { name: "Hera Pheri", year: 2000 }
  function cleanTitle(t) {
    let s = String(t || "");
    const year = (s.match(RX.year) || [])[0];
    s = s.split(/\s[|•｜]\s|\s-\s(?=full|official|hindi|english)/i)[0];
    s = s.replace(/\(?\b(19[4-9]\d|20[0-3]\d)\b\)?/g, " ")
      .replace(/\b(full|hd|4k|1080p|hindi|english|tamil|telugu|dubbed|movie|film|official|new|latest|blockbuster|superhit|super hit|web\s*series|season\s*\d+|all episodes|complete)\b/gi, " ")
      .replace(/पूरी\s*फिल्म|फुल\s*मूवी/g, " ")
      .replace(/[\[\]()|"“”]+/g, " ")
      .replace(/\s+/g, " ").trim();
    return { name: s, year: year ? Number(year) : null };
  }

  const api = { classify, cleanTitle, RX, ALLOW };
  root.YW = root.YW || {};
  root.YW.detect = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
