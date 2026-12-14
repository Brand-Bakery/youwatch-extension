# Contributing to YouWatch

Thanks for helping. YouWatch is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE) and is designed, built and maintained by Brand Bakery.

## Reporting a bug or asking for a feature

Open an issue with the **Bug report** or **Feature request** template. For a bug, include:

- your YouWatch version (Settings) and build (full or store),
- your Chrome version and OS,
- the steps that cause it, and what you expected,
- any entries from Settings > Diagnostics (the local error log).

Do not paste your watch history, account details, cookies or screenshots that show personal data.

Security problems go by email, not in an issue: see [SECURITY.md](SECURITY.md).

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Load `youwatch/` unpacked (see the [README](README.md)) and test your change on youtube.com.
3. Run `python3 store/build.py` and check that **both** builds still work. If your change only belongs in the full build, wrap it in `@cut:<name> start` / `@cut:<name> end` markers and list it in `store/profile.json`.
4. Keep pull requests small and focused on one change. Describe what changed and how you tested it.

### House rules for the code

- YouWatch exists to keep people focused. Changes that add feeds, autoplay or other pull-you-back features won't be merged.
- Data comes from youtube.com's own endpoints with the user's session. Every request goes through the shared rate-limited queue in `content/yt.js`. No bursts, no bulk background scans, no API keys.
- Route new errors into the local error log with `YW.err.report(err, { src, ctx })`.
- Every new feature registers a command in the Cmd+K palette.
- No analytics, trackers or remote code.

## Licence of contributions

By submitting a contribution, you agree that it may be distributed under the same licence as the project (PolyForm Noncommercial 1.0.0), and that Brand Bakery may also use it in its own builds of YouWatch, including the Chrome Web Store build. Only submit work you have the right to share.
