// One registry for every YouWatch action: the Cmd+K palette, the Cmd+/ shortcuts sheet and all key bindings read from here.
// Action: { id, title, section, icon, keywords, scope: "any"|"home"|"watch", key, synthKey, when(), run(ctx) }
//   key: default binding, e.g. "Mod+k", "Shift+r", "h", "g h". Mod is Cmd on Mac, Ctrl elsewhere.
//   synthKey: the action is still implemented by an older key handler (watch.js). run() fires that key.
//   The dispatcher here claims every bound combo first (window capture), so nothing fires twice.
// Custom bindings live in chrome.storage.local "keymap" as { id: "Mod+Shift+l" | "" } ("" = unbound).
window.YW = window.YW || {};
YW.commands = (() => {
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const actions = new Map();
  let custom = {};
  let pending = null; // first key of a "g x" sequence
  let pendingTimer = 0;
  const subs = new Set();

  // Bare keys YouTube's player owns, plus keys watch.js already uses. Custom bindings may not take these alone.
  const RESERVED = new Set(["k", "j", "l", "f", "m", "c", "t", "i", "n", "r", "x", "space", ",", ".", "/", "Shift+,", "Shift+.", "Shift+/", "Shift+n", "Shift+p",
    "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Escape", "Enter", "Tab", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  // Chrome keeps these for itself; a page can't reliably take them.
  const BROWSER = new Set(["Mod+t", "Mod+w", "Mod+n", "Mod+q", "Mod+l", "Mod+r", "Mod+Shift+t", "Mod+Shift+n", "Mod+Shift+w", "Mod+Tab", "Mod+Shift+Tab"]);

  const CODE = { Space: "space", Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Minus: "-", Equal: "=", Backquote: "`" };
  function keyName(e) {
    const c = e.code || "";
    if (c.startsWith("Key")) return c.slice(3).toLowerCase();
    if (c.startsWith("Digit")) return c.slice(5);
    if (CODE[c]) return CODE[c];
    if (["Shift", "Meta", "Control", "Alt", "CapsLock", "Fn"].includes(e.key)) return null;
    return e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key;
  }
  // Canonical combo string for a keydown, or null for a lone modifier.
  function combo(e) {
    const k = keyName(e);
    if (!k) return null;
    const mods = [];
    if (MAC ? e.metaKey : e.ctrlKey) mods.push("Mod");
    if (MAC && e.ctrlKey) mods.push("Ctrl");
    if (!MAC && e.metaKey) mods.push("Meta");
    if (e.altKey) mods.push("Alt");
    if (e.shiftKey) mods.push("Shift");
    return [...mods, k].join("+");
  }
  const SYM = MAC ? { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "Win" } : { Mod: "Ctrl", Ctrl: "Ctrl", Alt: "Alt", Shift: "Shift", Meta: "Win" };
  const KEYSYM = { Enter: "↵", Escape: "esc", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Backspace: "⌫", space: "Space", Tab: "Tab" };
  // "Mod+Shift+k" -> ["⌘","⇧","K"]; "g h" -> ["G","then","H"]
  function pretty(b) {
    if (!b) return [];
    return b.split(" ").flatMap((part, i) => {
      const bits = part.split("+").map((x, j, a) => (j < a.length - 1 ? SYM[x] || x : KEYSYM[x] || (x.length === 1 ? x.toUpperCase() : x)));
      return i ? ["then", ...bits] : bits;
    });
  }

  function binding(id) {
    const a = actions.get(id);
    if (!a) return "";
    return Object.prototype.hasOwnProperty.call(custom, id) ? custom[id] : a.key || "";
  }
  const isCustom = (id) => Object.prototype.hasOwnProperty.call(custom, id);

  function scopeNow() {
    if (location.pathname === "/watch") return "watch";
    const r = document.getElementById("youwatch-root");
    if (!r || !r.isConnected) return "other";
    // While the "what are you here for" sheet is up, only global actions fire.
    return r.shadowRoot && r.shadowRoot.querySelector(".root.sheet-open") ? "sheet" : "home";
  }
  const inScope = (a, s = scopeNow()) => a.scope === "any" || !a.scope || a.scope === s;
  const avail = (a) => inScope(a) && (!a.when || a.when());

  function register(a) {
    if (!a || !a.id) return;
    actions.set(a.id, { scope: "any", section: "YouWatch", icon: "command", keywords: "", ...a });
    emit();
  }
  function list({ all = false } = {}) { return [...actions.values()].filter((a) => all || avail(a)); }
  function emit() { subs.forEach((f) => { try { f(); } catch (e) {} }); }
  function onChange(f) { subs.add(f); return () => subs.delete(f); }

  async function run(id, ctx = {}) {
    const a = actions.get(id);
    if (!a || !a.run) return;
    if (!ctx.silent) recent(id);
    try { await a.run(ctx); } catch (e) { console.warn("YouWatch command failed", id, e); try { YW.err && YW.err.report(e, { src: "palette", ctx: id }); } catch (_) {} }
  }

  // ---------- recents ----------
  let recents = [];
  function recent(id) {
    const a = actions.get(id);
    if (!a || a.hidden || id === "palette.open" || id === "shortcuts.sheet") return;
    recents = [id, ...recents.filter((x) => x !== id)].slice(0, 6);
    try { chrome.storage.local.set({ paletteRecents: recents }); } catch (e) {}
  }

  // ---------- custom bindings ----------
  // Who else in this scope already uses a combo.
  function conflict(b, id) {
    const a = actions.get(id);
    for (const o of actions.values()) {
      if (o.id === id || binding(o.id) !== b) continue;
      if (!a || o.scope === "any" || a.scope === "any" || o.scope === a.scope) return o;
    }
    return null;
  }
  // Returns { ok, error?, took? }. took = action that lost the combo.
  async function setBinding(id, b) {
    const a = actions.get(id);
    if (!a) return { ok: false, error: "Unknown action" };
    if (b) {
      const bare = !/^(Mod|Ctrl|Alt|Meta)\+/.test(b) && !b.includes(" ");
      if (BROWSER.has(b)) return { ok: false, error: "Chrome keeps that one for itself." };
      if (bare && RESERVED.has(b) && a.scope !== "home") return { ok: false, error: `YouTube's player uses that key. Add ${SYM.Alt} or ${SYM.Mod}, or use a G sequence.` };
      if (bare && /^[0-9]$/.test(b)) return { ok: false, error: `Number keys seek the video. Try ${SYM.Alt} + number.` };
    }
    let took = null;
    if (b) {
      took = conflict(b, id);
      if (took) custom[took.id] = "";
    }
    if (b === (a.key || "")) delete custom[id]; else custom[id] = b;
    await chrome.storage.local.set({ keymap: custom });
    emit();
    return { ok: true, took };
  }
  async function reset(id) {
    if (id) delete custom[id]; else custom = {};
    await chrome.storage.local.set({ keymap: custom });
    emit();
  }

  // ---------- dispatcher ----------
  const typing = (e) => {
    const t = (e.composedPath && e.composedPath()[0]) || e.target;
    if (!t || !t.tagName) return false;
    const tag = t.tagName.toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || t.isContentEditable;
  };
  function find(b) {
    const s = scopeNow();
    // Scoped actions win over "any" ones on the same combo.
    let hit = null;
    for (const a of actions.values()) {
      if (binding(a.id) !== b || !inScope(a, s) || (a.when && !a.when())) continue;
      if (!hit || (hit.scope === "any" && a.scope !== "any")) hit = a;
    }
    return hit;
  }
  const hasPrefix = (k) => [...actions.values()].some((a) => { const b = binding(a.id); return b && b.startsWith(k + " ") && avail(a); });

  function onKey(e) {
    if (e.__ywSynth) return;
    if (YW.palette && YW.palette.isOpen() && !e.__ywGlobal) return; // the palette handles its own keys
    const c = combo(e);
    if (!c) return;
    const mod = /^(Mod|Ctrl|Alt|Meta)\+/.test(c);
    if (typing(e) && !mod) return; // bare keys never fire while typing; modifier combos do
    const t0 = e.composedPath && e.composedPath()[0];
    if (c === "Enter" && t0 && /^(BUTTON|A)$/.test(t0.tagName || "")) return; // Enter on a focused button clicks it
    if (pending) {
      const seq = pending + " " + c;
      pending = null; clearTimeout(pendingTimer);
      const a = find(seq);
      if (a) { stop(e); run(a.id); }
      return;
    }
    const a = find(c);
    if (a) { stop(e); run(a.id); return; }
    if (!mod && hasPrefix(c)) { stop(e); pending = c; pendingTimer = setTimeout(() => { pending = null; }, 1200); return; }
    // A rebound action's old key stops working, so a rebind really moves it.
    const s = scopeNow();
    if ([...actions.values()].some((x) => x.synthKey === c && isCustom(x.id) && inScope(x, s))) stop(e);
  }
  function stop(e) { e.preventDefault(); e.stopImmediatePropagation(); e.stopPropagation(); }
  // Window capture runs before YouTube's handlers and before the YouWatch shadow roots swallow keys.
  window.addEventListener("keydown", onKey, true);
  // While typing in any field, bare keys stay with that field. Our panels live in shadow roots, so
  // YouTube's player (listening on document) would still see K/J/L/F/M. Stop them at the field's
  // shadow host after the field's own handlers ran. YouTube's own fields already guard themselves. Esc and modifier combos pass through.
  ["keydown", "keypress", "keyup"].forEach((type) => document.addEventListener(type, (e) => {
    if (e.key === "Escape" || e.metaKey || e.ctrlKey || e.altKey || !typing(e)) return;
    const t = e.composedPath()[0], root = t.getRootNode && t.getRootNode();
    if (root && root.host) root.host.addEventListener(type, (ev) => { if (ev === e) ev.stopPropagation(); }, { once: true });
  }, true));

  // Fire an old single-key shortcut (watch.js listens on document).
  function synth(key, opts = {}) {
    const code = /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : /^[0-9]$/.test(key) ? "Digit" + key : key;
    const ev = new KeyboardEvent("keydown", { key, code, bubbles: true, composed: true, cancelable: true, ...opts });
    ev.__ywSynth = true;
    document.dispatchEvent(ev);
  }

  try {
    chrome.storage.local.get(["keymap", "paletteRecents"]).then((r) => { custom = r.keymap || {}; recents = r.paletteRecents || []; emit(); });
    chrome.storage.onChanged.addListener((ch) => {
      if (ch.keymap) { custom = ch.keymap.newValue || {}; emit(); }
      if (ch.paletteRecents) recents = ch.paletteRecents.newValue || [];
    });
  } catch (e) { /* not in an extension page */ }

  return {
    MAC, register, list, run, binding, isCustom, setBinding, reset, pretty, combo, conflict, onChange, synth, scopeNow,
    get: (id) => actions.get(id),
    recents: () => recents.filter((id) => actions.has(id) && avail(actions.get(id))),
    available: avail
  };
})();
