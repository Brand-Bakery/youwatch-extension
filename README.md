# YouWatch

A calmer YouTube, as a Chrome extension. YouWatch replaces the youtube.com home page with mood homes (Learn, Entertainment, Time pass, Lo-fi, Chill), asks what you're here for before you watch, keeps a daily watch budget, and takes recommendations, comments, Shorts and autoplay off the watch page.

Designed, built and maintained by [Brand Bakery](https://www.brandbakery.tech). Product page and privacy policy: [brandbakery.tech/products/youwatch](https://www.brandbakery.tech/products/youwatch).

YouWatch is **source-available**: the full source is here for you to read, run and change for yourself. See [Licence](#licence).

> **Unofficial.** YouWatch is not affiliated with or endorsed by YouTube or Google. It reads YouTube's own internal API from your signed-in browser session, which YouTube does not document and can change or restrict at any time. Use it at your own risk.

## Screenshots

_Screenshots coming soon._

<!-- Add images to docs/screenshots/ and list them here, for example:
![Home](docs/screenshots/home.png)
![Watch page](docs/screenshots/watch.png)
-->

## Install from source (load unpacked)

Needs Chrome 111 or newer. The on-device AI features need Chrome 138 or newer.

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `youwatch/` folder.
4. Open youtube.com.

To update, pull the latest code and click the reload icon on the YouWatch card in `chrome://extensions`.

## Full build and store build

One codebase makes two builds:

| | Full build | Store build |
|---|---|---|
| What | Every feature | The Chrome Web Store version |
| Where | This repository (`youwatch/` or `dist/full`) | Chrome Web Store |
| Updates | Pull and reload, or the opt-in update check in Settings | Automatic, from the Web Store |

The store build leaves out the features listed in [`store/profile.json`](store/profile.json), the ones that would not pass Web Store review. In the code, those parts sit between `@cut:<name> start` and `@cut:<name> end` markers, and runtime checks read `YW_BUILD.cut`.

To make both builds:

```sh
python3 store/build.py
```

This writes `dist/full`, `dist/store` and a zip of each. You can load `dist/full` the same way as above.

## Privacy

- No API key is needed for YouTube. Optional keys you add (for example a movie-database key) stay in `chrome.storage` on your computer and are left out of backups.
- Sessions, budget, saves and paths are stored in Chrome on your machine, plus a data folder if you choose one. Nothing is sent to a server run by this project.

## Layout

- `youwatch/`: the extension source (the full build). See [`youwatch/README.md`](youwatch/README.md) for a file-by-file map.
- `store/`: the store build script and its cut list.
- `docs/`: the privacy policy.
- `mcp/`: an optional local MCP server that lets an AI assistant read your saved notes.

If YouTube changes its internal format and a row goes empty, the parsers in `youwatch/content/yt.js` are where to look.

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## Licence

YouWatch is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE).

In plain words: **free for personal use, change it as much as you like, no commercial use.**

- You may use it, run it and change it for yourself.
- You may share it and your changes for noncommercial purposes, as long as the licence and its `Required Notice` line go with every copy.
- You may not sell it, charge for it, or use it to make money.

This summary is not the licence. The [LICENSE](LICENSE) file is what counts. For commercial use, write to support@brandbakery.tech.

Third-party code and fonts bundled with YouWatch keep their own licences; see [THIRD_PARTY.md](THIRD_PARTY.md).

Copyright (c) 2026 Brand Bakery.
