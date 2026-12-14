// Real links on YouWatch video cards, so right-click "Open link in new tab", middle-click and
// Cmd/Ctrl-click work. Plain left-click still runs each surface's own handler.
// Links are added the first time the pointer reaches a card: thumbnails and titles get an
// <a href> with display:contents, so layout and styles don't change.
(() => {
  if (window.__ywLinks) return;
  window.__ywLinks = true;

  const ACTS = new Set(["focus", "play", "cc-play", "seek"]);
  const BOX = ".hero, .bn, .tall, .card"; // video containers that carry data-id without an action
  const STYLE = "display:contents;color:inherit;text-decoration:none";

  function urlFor(el) {
    const d = el.dataset;
    if (d.act && ACTS.has(d.act) && d.id) return "/watch?v=" + encodeURIComponent(d.id) + (d.act === "seek" && d.t ? "&t=" + Math.floor(+d.t) + "s" : "");
    if (d.cp === "play" && d.id) return "/watch?v=" + encodeURIComponent(d.id);
    if (d.cp === "pl" && d.v) return "/watch?v=" + encodeURIComponent(d.v) + (d.l ? "&list=" + encodeURIComponent(d.l) : "");
    if (!d.act && !d.cp && d.id && el.matches(BOX)) return "/watch?v=" + encodeURIComponent(d.id);
    return "";
  }
  // The element whose action a click would run: the nearest one carrying data-act or data-cp.
  function owner(path) {
    for (const n of path) {
      if (!n || n.nodeType !== 1) continue;
      if (n.tagName === "A" && n.classList.contains("yw-a")) continue;
      if (n.hasAttribute("data-act") || n.hasAttribute("data-cp")) return n;
      if (n.hasAttribute("data-id") && n.matches(BOX)) return n;
      if (n === document.body) return null;
    }
    return null;
  }
  function wrap(node, href) {
    if (!node || !node.parentNode || node.closest("a, button")) return;
    const a = document.createElement("a");
    a.className = "yw-a"; a.href = href; a.setAttribute("style", STYLE); a.draggable = false;
    node.parentNode.insertBefore(a, node);
    a.appendChild(node);
  }
  function linkify(el) {
    const href = urlFor(el);
    if (!href || el.dataset.ywA === href) return;
    el.dataset.ywA = href;
    if (el.tagName === "BUTTON") return; // a link inside a button isn't clickable as a link
    el.querySelectorAll("img").forEach((img) => wrap(img, href));
    const titles = el.querySelectorAll(".c-title, .cap, h3, .art, .t-title, .title");
    const text = titles.length ? [...titles].filter((t) => !t.parentNode.closest(".c-title, .cap, h3, .art, .t-title, .title")) : (el.querySelector("img") ? [] : [el]);
    text.forEach((t) => {
      if (t.querySelector("button, a, input")) return;
      if (t === el) { const a = document.createElement("a"); a.className = "yw-a"; a.href = href; a.setAttribute("style", STYLE); a.draggable = false; while (el.firstChild) a.appendChild(el.firstChild); el.appendChild(a); return; }
      wrap(t, href);
    });
  }

  // Moving a node into an <a> while the left button is down (or in the same input event as the
  // press) makes Chrome drop the click. So links are added a tick later and never mid-press.
  // Middle/right presses link right away, so the new-tab menu and middle-click see the href.
  const rep = (err) => YW.err && YW.err.report(err, { src: "links", ctx: "linkify" });
  const queue = new Set();
  let pressed = false, flushT = 0;
  function flush() {
    flushT = 0;
    if (pressed) return;
    queue.forEach((el) => { try { if (el.isConnected) linkify(el); } catch (err) { rep(err); } });
    queue.clear();
  }
  const later = () => { if (!flushT) flushT = setTimeout(flush, 0); };
  const onPointer = (e) => {
    try {
      if (e.type === "pointerdown" && e.button === 0) { pressed = true; return; }
      const el = owner(e.composedPath());
      if (!el) return;
      if (e.type === "pointerdown") { linkify(el); return; }
      if (el.dataset.ywA === urlFor(el)) return;
      queue.add(el); later();
    } catch (err) { rep(err); }
  };
  const release = () => { if (pressed) { pressed = false; setTimeout(later, 0); } };
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", release, true);
  // pointerdown too, in case a right or middle press lands before any hover reached the card.
  document.addEventListener("pointerover", onPointer, true);
  document.addEventListener("pointerdown", onPointer, true);

  // Middle-click: handled here for every video, link or not, so it works on the first press even when
  // an overlay (caption, expanded card, banner) sits over the thumbnail. Opens a background tab.
  const MAC = /Mac/.test(navigator.platform || navigator.userAgent);
  let midUrl = "";
  function urlAt(e) {
    const el = owner(e.composedPath());
    return el ? urlFor(el) : "";
  }
  document.addEventListener("mousedown", (e) => {
    if (e.button !== 1) return;
    try { midUrl = urlAt(e); if (midUrl) e.preventDefault(); } catch (err) { midUrl = ""; rep(err); } // no autoscroll over a card
  }, true);
  document.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    const url = midUrl || urlAt(e); midUrl = "";
    if (!url) return;
    e.preventDefault(); e.stopPropagation();
    try {
      const a = document.createElement("a");
      a.href = url; a.style.display = "none";
      document.documentElement.appendChild(a);
      a.dispatchEvent(new MouseEvent("click", { bubbles: false, cancelable: true, metaKey: MAC, ctrlKey: !MAC, button: 0 }));
      a.remove();
    } catch (err) { rep(err); window.open(url, "_blank", "noopener"); }
  }, true);

  // Cmd/Ctrl/Shift-click: let the browser open the tab, and keep our handlers out of it.
  // Plain click: stop the link's own navigation, our handler does the rest.
  document.addEventListener("click", (e) => {
    const a = e.composedPath().find((n) => n && n.tagName === "A" && n.classList && n.classList.contains("yw-a"));
    if (!a) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) { e.stopPropagation(); return; }
    e.preventDefault();
  }, true);
})();
