# YouWatch

A calmer YouTube, as a Chrome extension. It replaces the youtube.com home, search and channel pages with mood homes,
asks what you're here for before you watch, keeps a daily watch budget, and takes recommendations, comments,
Shorts and autoplay off the watch page.

Data comes from YouTube's own internal API with your signed-in session. No API key, no server.
Everything YouWatch stores stays in Chrome on this computer, plus a data folder if you choose one.

## Install (unpacked)
1. Open chrome://extensions
2. Turn on Developer mode (top right)
3. Click "Load unpacked" and pick this folder
4. Open youtube.com

Needs Chrome 111 or newer. On-device AI features need Chrome 138 or newer.

## Layout
- `manifest.json`: permissions and the content script order. Scripts are grouped by page: one group loads everywhere,
  one everywhere except `/watch` (home, search, channel, shelves, subscriptions), one on `/watch` only. Keep the
  `content_scripts` list at 10 entries or fewer: Chrome orders manifest groups by a text id, so an 11th group runs out of order.
- `content/lazy.js`: adds the watch group to a tab that reaches a video without a page load.
- `update-bg.js`, `content/update.js`: opt-in "new version" check against GitHub releases (not in the Web Store build).
- `background.js`, `errors-bg.js`, `backup-core.js`, `tabs-bg.js`: service worker (assets, search suggestions, folder sync, error log, open tabs).
- `content/build.js`: which build this is. Blocks between `@cut:<name> start` and `@cut:<name> end` are removed by the store build.
- `content/early.js`, `early.css`: run before YouTube paints. Page takeover, Shorts redirect, calm watch CSS.
- `content/yt.js`: InnerTube client and parsers. Requests go through one rate-limited queue.
- `content/store.js`: cached access to `chrome.storage.local`. Use `YW.store.update` for read-modify-write.
- `content/app.js` + `app.css`: Home, Search, Settings. `chanpage.js`, `subs.js`, `discover.js`, `dashboard.js`, `library*.js`: the other pages.
- `content/watch.js`: watch page. `transcript.js`, `ai.js`, `chapters.js`, `sketch.js`, `moviesubs.js`, `channel-card.js`: its panels.
- `content/palette.js`, `commands.js`, `actions.js`, `keys.js`: command palette and shortcuts.
- `content/errors.js`: runtime error log. New code reports failures with `YW.err.report(err, { src, ctx })`.

If YouTube changes its internal format and a row goes empty, the parsers in `content/yt.js` are where to look.
"Open YouTube" in the account menu shows YouTube's own page in that tab.

Fonts in `fonts/` are under the SIL Open Font License; the licence texts sit beside them.
