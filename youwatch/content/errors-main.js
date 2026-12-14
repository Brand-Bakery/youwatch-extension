// Runtime error watcher for YouWatch's page-world scripts (main.js, transcript-main.js, moviesubs-main.js).
// Posts each error to content/errors.js, which keeps only the ones thrown from YouWatch files.
(() => {
  if (window.__ywErrHook) return;
  window.__ywErrHook = true;
  const ours = (s) => /chrome-extension:\/\/[^/]+\/content\/(main|transcript-main|moviesubs-main)\.js/.test(s || "");
  const post = (o) => { try { window.postMessage({ ywErr: o }, location.origin); } catch (e) {} };
  window.addEventListener("error", (ev) => {
    const stack = (ev.error && ev.error.stack) || "";
    if (!ours(ev.filename) && !ours(stack)) return;
    post({ msg: String(ev.message || ev.error).slice(0, 1000), stack: String(stack).slice(0, 4000), file: ev.filename, line: ev.lineno, col: ev.colno });
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason, stack = (r && r.stack) || "";
    if (!ours(stack)) return;
    post({ msg: String((r && r.message) || r).slice(0, 1000), stack: String(stack).slice(0, 4000) });
  });
})();
