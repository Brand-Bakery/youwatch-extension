// Watch page in the YouWatch look: corner nav, video in focus, channel / today / chapters cards on the right,
// learned + save + path actions, timestamped notes, watch-time tracking and "done for now".
(function () {
  if (window.top !== window) return;
  const { store, icon, ui } = YW;
  const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = ui.fmtTime;
  const isWatch = () => location.pathname === "/watch";
  const vid = () => new URLSearchParams(location.search).get("v");
  const video = () => document.querySelector("#movie_player video.html5-main-video") || document.querySelector("video.html5-main-video") || document.querySelector("#movie_player video");

  const H = {};            // hosts: side, head, panels, over
  let loop = null, tickN = 0, stopped = false, lastId = null, renderKey = "", chapterCache = { id: null, list: [] }, noteT = null;

  const EXTRA_CSS = `
    :host { all: initial; }
    .tbud { position: fixed; top: 18px; right: var(--yw-dk-r, 24px); z-index: 2020; height: 40px; padding: 0 16px 0 13px; border-radius: 999px; display: inline-flex; align-items: center; gap: 8px;
      font: 500 14px var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); color: #fff; font-variant-numeric: tabular-nums;
      background: rgba(16,15,14,.6); backdrop-filter: blur(40px) saturate(180%) brightness(.85); -webkit-backdrop-filter: blur(40px) saturate(180%) brightness(.85);
      border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.12), 0 10px 30px rgba(0,0,0,.4); }
    .tbud b { font-weight: 600; } .tbud span { color: var(--dim); } .tbud.over b { color: #E8A87C; }
    .cnav { position: fixed; top: 18px; left: 18px; z-index: 2024; font-family: var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); }
    .cn-btn { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; color: #fff; cursor: pointer;
      background: rgba(16,15,14,.6); backdrop-filter: blur(40px) saturate(180%) brightness(.85); -webkit-backdrop-filter: blur(40px) saturate(180%) brightness(.85);
      border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.12), 0 10px 30px rgba(0,0,0,.4); transition: opacity .2s, transform .2s; }
    .cn-card { position: absolute; top: 0; left: 0; width: 264px; max-height: calc(100vh - 36px); overflow-y: auto; scrollbar-width: none; overscroll-behavior: contain;
      padding: 8px; border-radius: 24px; display: flex; flex-direction: column; gap: 2px; color: var(--text);
      background: linear-gradient(180deg, rgba(34,32,30,.86), rgba(18,17,16,.92)); backdrop-filter: blur(60px) saturate(180%) brightness(.8); -webkit-backdrop-filter: blur(60px) saturate(180%) brightness(.8);
      border: 1px solid rgba(255,255,255,.16); box-shadow: 0 30px 90px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.12);
      transform-origin: top left; transform: scale(.6); opacity: 0; pointer-events: none;
      transition: transform .32s cubic-bezier(.22,.9,.24,1) .18s, opacity .2s .18s; }
    .cn-card::-webkit-scrollbar { display: none; }
    .cnav:hover .cn-card, .cnav.pin .cn-card, .cnav:focus-within .cn-card { transform: none; opacity: 1; pointer-events: auto; transition-delay: 0s; }
    .cnav:hover .cn-btn, .cnav.pin .cn-btn, .cnav:focus-within .cn-btn { opacity: 0; transform: scale(.8); }
    .cn-it { display: flex; align-items: center; gap: 12px; height: 42px; padding: 0 12px; border-radius: 14px; font-size: 14.5px; font-weight: 500; color: rgba(245,245,247,.86); text-align: left; cursor: pointer; transition: background .14s; }
    .cn-it:hover, .cn-it:focus-visible { background: rgba(255,255,255,.1); color: #fff; outline: none; }
    .cn-it svg { flex: none; opacity: .8; }
    /* @cut:ytWordmark start */
    .cn-it .logo { width: 22px; height: 16px; border-radius: 5px; background: #FF0033; display: grid; place-items: center; color: #fff; flex: none; }
    .cn-it .logo svg { opacity: 1; }
    /* @cut:ytWordmark end */
    .cn-it .cn-dot { width: 22px; display: grid; place-items: center; flex: none; background: none; }
    .cn-it .cn-dot svg { opacity: 1; }
    .cn-q { display: flex; align-items: center; gap: 10px; height: 42px; margin: 2px 0 4px; padding: 0 12px; border-radius: 14px; color: var(--faint);
      background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.1); cursor: text; }
    .cn-q:focus-within { border-color: rgba(255,255,255,.32); color: var(--dim); }
    .cn-q svg { flex: none; }
    .cn-q input { flex: 1; min-width: 0; border: 0; outline: 0; background: none; color: #fff; font: 500 14.5px var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); }
    .cn-q input::placeholder { color: rgba(255,255,255,.42); }
    .cn-q input::-webkit-search-cancel-button { display: none; }
    .cn-card .suggest { position: static; padding: 4px; margin-bottom: 4px; border-radius: 16px; background: rgba(255,255,255,.04); box-shadow: none; border: 1px solid rgba(255,255,255,.08); animation: none; }
    .cn-card .sg { height: 40px; padding: 0 12px; font-size: 14px; border-radius: 12px; gap: 10px; }
    .cn-sep { height: 1px; margin: 6px 10px; background: rgba(255,255,255,.1); flex: none; }
    .cn-card .label { padding: 6px 12px 4px; }
    .ntabs { display: inline-flex; padding: 3px; border-radius: 999px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.1); }
    .ntabs button { height: 30px; padding: 0 14px; border-radius: 999px; font-size: 13px; font-weight: 500; color: var(--dim); }
    .ntabs button.on { background: rgba(255,255,255,.92); color: #0A0A0B; font-weight: 600; }
    .nbody, .pbody { display: flex; flex-direction: column; gap: 10px; flex: 1; min-height: 0; }
    .nbody { overflow-y: auto; scrollbar-width: none; }
    .notes[data-tab="notes"] .pbody, .notes[data-tab="pad"] .nbody { display: none; }
    .pad { flex: 1; min-height: 0; width: 100%; box-sizing: border-box; resize: none; padding: 4px 2px; border: 0; outline: 0; background: none; color: var(--text);
      font: 400 15px/1.6 var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); scrollbar-width: none; }
    .pad::placeholder { color: var(--faint); }
    .wrap { font-family: var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); color: var(--text); font-size: 15px; line-height: 1.35; -webkit-font-smoothing: antialiased; }
    .head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px 20px; margin: 14px 0 8px; }
    .head > div:first-child { flex: 1 1 320px; }
    .head h1 { font-size: 26px; font-weight: 600; letter-spacing: -.6px; line-height: 1.2; margin-top: 8px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .acts { display: flex; gap: 10px; flex: none; }
    .hmeta { margin-top: 8px; font-size: 14px; color: rgba(245,245,247,.7); font-variant-numeric: tabular-nums; min-height: 18px; }
    .acts .btn-glass.rate.on { background: #fff; color: #0A0A0B; }
    .rail .cc-btn.rate.on { background: #fff; color: #0A0A0B; }
    .rail:not(.cine) .co { display: none; }
    .acts .btn-white.done { background: rgba(70,211,105,.18); color: #46D369; box-shadow: inset 0 0 0 1px rgba(70,211,105,.5); }
    .notes { position: fixed; top: var(--yw-dk-t, 76px); right: var(--yw-dk-r, 24px); bottom: var(--yw-dk-b, 24px); width: var(--yw-dk-w, 380px); max-width: calc(100vw - 32px); box-sizing: border-box; z-index: 2022; padding: 18px 20px 20px; border-radius: 28px;
      background: linear-gradient(180deg, rgba(40,38,36,.58), rgba(22,21,20,.68)); backdrop-filter: blur(60px) saturate(180%); -webkit-backdrop-filter: blur(60px) saturate(180%);
      border: 1px solid rgba(255,255,255,.16); box-shadow: 0 30px 80px rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.14);
      display: flex; flex-direction: column; gap: 12px; overflow: hidden;
      transform: translateX(calc(100% + 48px)); opacity: 0; pointer-events: none; transition: transform .38s cubic-bezier(.22,.9,.24,1), opacity .25s; }
    .notes.open { transform: none; opacity: 1; pointer-events: auto; }
    .cchrome { position: fixed; z-index: 2021; pointer-events: none; opacity: 0; transition: opacity .35s; }
    .cchrome.show { opacity: 1; }
    .csearch { position: fixed; z-index: 2024; display: flex; flex-direction: column; border-radius: 21px; overflow: hidden;
      background: rgba(16,15,14,.78); border: 1px solid rgba(255,255,255,.18); box-shadow: inset 0 1px 0 rgba(255,255,255,.14), 0 10px 30px rgba(0,0,0,.45);
      backdrop-filter: blur(40px) saturate(180%) brightness(.85); -webkit-backdrop-filter: blur(40px) saturate(180%) brightness(.85); animation: csIn .26s cubic-bezier(.22,.9,.24,1); }
    @keyframes csIn { from { width: 42px; opacity: .6; } }
    .csearch .cn-q { margin: 0; height: 40px; padding: 0 14px 0 12px; border-radius: 0; background: transparent; border: 0; color: rgba(255,255,255,.75); }
    .csearch .cn-q button { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; color: rgba(255,255,255,.6); cursor: pointer; flex: none; }
    .csearch .cn-q button:hover { background: rgba(255,255,255,.12); color: #fff; }
    .csearch .suggest { position: static; padding: 4px 6px 6px; border-radius: 0; border-top: 1px solid rgba(255,255,255,.1); background: transparent; box-shadow: none; border-left: 0; border-right: 0; border-bottom: 0; animation: none; backdrop-filter: none; -webkit-backdrop-filter: none; }
    .cchrome.srch { opacity: 1; }
    .cchrome.srch [data-act="cc-search"], .cchrome.srch [data-act="cc-eye"], .cchrome.srch .cc-title { visibility: hidden; }
    .cc-grab { position: absolute; left: 50%; bottom: -30px; transform: translateX(-50%); width: 120px; height: 24px; display: grid; place-items: center; cursor: grab; touch-action: none; pointer-events: none; }
    .cchrome.show .cc-grab { pointer-events: auto; }
    .cc-grab i { width: 64px; height: 6px; border-radius: 3px; background: rgba(255,255,255,.42); box-shadow: 0 1px 6px rgba(0,0,0,.4); transition: background .15s, width .2s; }
    .cc-grab:hover i, .cc-grab.drag i { background: #fff; width: 80px; }
    .cc-grab.drag { cursor: grabbing; }
    .cchrome.lk .cc-grab,
    .cchrome.lk .cc-tl, .cchrome.lk .cc-tr > :not([data-act="lock"]) { display: none; }
    .cchrome.fs .cc-rz.tl, .cchrome.fs .cc-rz.bl { left: 0; } .cchrome.fs .cc-rz.tr, .cchrome.fs .cc-rz.br { right: 0; }
    .cchrome.fs .cc-rz.tl, .cchrome.fs .cc-rz.tr { top: 0; } .cchrome.fs .cc-rz.bl, .cchrome.fs .cc-rz.br { bottom: 0; }
    .cchrome.show .cc-btn, .cchrome.show .cc-title, .cchrome.show .cc-rz { pointer-events: auto; }
    .cc-rz { position: absolute; width: 34px; height: 34px; pointer-events: none; touch-action: none; opacity: 0; transition: opacity .25s; }
    .cc-rz.near, .cc-rz.drag { opacity: 1; }
    .cc-rz::before { content: ""; position: absolute; inset: 9px; border: 3px solid rgba(255,255,255,.55); border-radius: 3px; transition: border-color .15s, inset .15s; }
    .cc-rz:hover::before, .cc-rz.drag::before { border-color: #fff; inset: 6px; }
    .cc-rz.tl { left: -17px; top: -17px; cursor: nwse-resize; } .cc-rz.tl::before { border-right: 0; border-bottom: 0; border-top-left-radius: 10px; }
    .cc-rz.tr { right: -17px; top: -17px; cursor: nesw-resize; } .cc-rz.tr::before { border-left: 0; border-bottom: 0; border-top-right-radius: 10px; }
    .cc-rz.bl { left: -17px; bottom: -17px; cursor: nesw-resize; } .cc-rz.bl::before { border-right: 0; border-top: 0; border-bottom-left-radius: 10px; }
    .cc-rz.br { right: -17px; bottom: -17px; cursor: nwse-resize; } .cc-rz.br::before { border-left: 0; border-top: 0; border-bottom-right-radius: 10px; }
    .cc-btn { width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; color: #fff; cursor: pointer;
      background: rgba(16,15,14,.7); backdrop-filter: blur(40px) saturate(180%) brightness(.85); -webkit-backdrop-filter: blur(40px) saturate(180%) brightness(.85);
      border: 1px solid rgba(255,255,255,.18); box-shadow: inset 0 1px 0 rgba(255,255,255,.14), 0 10px 30px rgba(0,0,0,.45); transition: background .15s, transform .15s; }
    .cc-btn:hover { background: rgba(60,58,56,.85); transform: scale(1.06); }
    .cc-btn.txt { width: auto; padding: 0 16px; border-radius: 21px; font: 600 13.5px var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); }
    .cc-btn.on { background: rgba(255,255,255,.92); color: #0A0A0B; }
    .cc-tl { position: absolute; top: 18px; left: 18px; display: flex; align-items: center; gap: 10px; }
    .cc-tr { position: absolute; top: 18px; right: 18px; display: flex; gap: 10px; }
    .cc-title { display: flex; flex-direction: column; gap: 2px; max-width: 520px; padding: 9px 16px; border-radius: 16px;
      background: rgba(16,15,14,.74); backdrop-filter: blur(40px) saturate(180%) brightness(.85); -webkit-backdrop-filter: blur(40px) saturate(180%) brightness(.85); border: 1px solid rgba(255,255,255,.16); box-shadow: 0 10px 30px rgba(0,0,0,.45);
      opacity: 0; transform: translateX(-8px); transition: opacity .25s, transform .25s; pointer-events: none !important; }
    .cc-title b { font-size: 14.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cc-title span { font-size: 12.5px; color: rgba(245,245,247,.62); } .cc-title span.warn { color: var(--warn); }
    .cc-tl:hover .cc-title, .cchrome.peek .cc-title { opacity: 1; transform: none; }
    .cc-notes { position: absolute; top: 50%; right: -64px; transform: translateY(-50%); }
    .rail { position: fixed; z-index: 2021; display: flex; flex-direction: column; gap: 8px; padding: 8px; border-radius: 30px;
      background: rgba(16,15,14,.55); backdrop-filter: blur(40px) saturate(180%) brightness(.85); -webkit-backdrop-filter: blur(40px) saturate(180%) brightness(.85);
      border: 1px solid rgba(255,255,255,.14); box-shadow: inset 0 1px 0 rgba(255,255,255,.12), 0 18px 50px rgba(0,0,0,.45);
      opacity: 0; pointer-events: none; transform: translateX(6px); transition: opacity .3s, transform .3s; }
    .rail.show { opacity: 1; pointer-events: auto; transform: none; }
    .rail .cc-btn { box-shadow: none; background: rgba(255,255,255,.06); border-color: rgba(255,255,255,.1); position: relative; }
    .rail .cc-btn:hover { background: rgba(255,255,255,.18); }
    .rail:not(.ai) .yw-ai-btn { display: none; }
    .rail .cc-btn.mini { font: 600 11.5px var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); letter-spacing: -.2px; }
    .rail .sep { height: 1px; margin: 2px 6px; background: rgba(255,255,255,.14); }
    .rail.cine .nm { display: none; }
    .rail .cc-btn[data-tip]:hover::after { content: attr(data-tip); position: absolute; right: calc(100% + 12px); top: 50%; transform: translateY(-50%); white-space: nowrap;
      padding: 7px 12px; border-radius: 12px; font: 600 12.5px var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); color: #fff;
      background: rgba(16,15,14,.9); border: 1px solid rgba(255,255,255,.14); box-shadow: 0 10px 30px rgba(0,0,0,.4); pointer-events: none; }
    .cc-notes:hover { transform: translateY(-50%) scale(1.06); }
    /* Short frames: the rail tightens first, then its last tools fold into the ⋯ menu (placeRail / fitRail). */
    .rail.sm { gap: 4px; padding: 6px; border-radius: 24px; }
    .rail.sm .cc-btn { width: 34px; height: 34px; }
    .rail.sm .cc-btn svg { width: 16px; height: 16px; }
    .rail.sm .cc-btn.mini { font-size: 10.5px; }
    .rail.sm .sep { margin: 1px 5px; }
    .rail .of { display: none !important; }
    .menu.rl-menu { min-width: 200px; }
    .menu.rl-menu button svg { flex: none; opacity: .9; }
    .menu.rl-menu button b { margin-left: auto; font-weight: 600; font-size: 12.5px; color: var(--dim); }
    /* Normal watch page: one corner handle on the player resizes it; the right column and title reflow. */
    .pw-rz { position: fixed; z-index: 2021; width: 34px; height: 34px; cursor: nwse-resize; touch-action: none; opacity: 0; pointer-events: none; transition: opacity .25s; }
    .pw-rz.show { pointer-events: auto; }
    .pw-rz.near, .pw-rz.drag { opacity: 1; }
    .pw-rz::before { content: ""; position: absolute; inset: 9px; border: 3px solid rgba(255,255,255,.55); border-left: 0; border-top: 0; border-bottom-right-radius: 10px; transition: border-color .15s, inset .15s; }
    .pw-rz:hover::before, .pw-rz.drag::before { border-color: #fff; inset: 6px; }
    .notes { visibility: visible; }
    .info { position: fixed; left: 50%; top: 50%; width: 680px; max-height: 560px; z-index: 2022; padding: 26px 30px 34px; border-radius: 34px;
      background: linear-gradient(160deg, rgba(255,255,255,.14), rgba(255,255,255,.03) 40%), rgba(16,15,14,.52);
      backdrop-filter: blur(60px) saturate(160%) brightness(.55); -webkit-backdrop-filter: blur(60px) saturate(160%) brightness(.55);
      border: 1px solid rgba(255,255,255,.22);
      box-shadow: 0 40px 120px rgba(0,0,0,.55), inset 0 1.5px 0 rgba(255,255,255,.38), inset 0 -1px 0 rgba(255,255,255,.08), inset 0 0 40px rgba(255,255,255,.04);
      display: flex; flex-direction: column; gap: 16px; overflow-y: auto; scrollbar-width: none; overscroll-behavior: contain;
      -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 40px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 40px), transparent);
      transform: translate(-50%, -50%) scale(.94); opacity: 0; pointer-events: none; transition: transform .38s cubic-bezier(.22,.9,.24,1), opacity .25s; }
    .info::-webkit-scrollbar { display: none; }
    a.kch { color: inherit; text-decoration: none; transition: opacity .15s; }
    a.kch:hover { opacity: .75; }
    a.kch:focus-visible { outline: none; border-radius: 4px; box-shadow: 0 0 0 2px rgba(255,255,255,.35); }
    .info > * { flex: none; }
    .info.open { transform: translate(-50%, -50%); opacity: 1; pointer-events: auto; }
    .info .ihead { display: flex; justify-content: space-between; align-items: center; }
    .info .x { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; color: var(--dim); }
    .info .x:hover { background: rgba(255,255,255,.1); color: #fff; }
    .info h2 { margin: -4px 0 0; font-size: 24px; font-weight: 600; letter-spacing: -.4px; line-height: 1.25; }
    .info .chan { display: flex; align-items: center; gap: 12px; height: auto; padding: 10px 14px 10px 10px; border-radius: 18px; font-size: 15px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.08); color: #F5F5F7; text-decoration: none; cursor: pointer; transition: background .15s; }
    .info .chan:hover { background: rgba(255,255,255,.11); }
    .info .chan > div { flex: 1; min-width: 0; } .info .chan > svg { opacity: .5; }
    .info .chan .mono { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; font-style: normal; font-weight: 600; font-size: 18px; background: linear-gradient(135deg, #ff4d6d, #c2185b); flex: none; }
    .info .when { font-size: 13px; color: var(--faint); }
    .info .desc.dim { color: var(--faint); }
    .info .chan img { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; }
    .info .chan b { display: block; font-size: 15px; } .info .chan span { color: var(--dim); font-size: 13px; }
    .info .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .info .stat { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; padding: 12px 16px; border-radius: 18px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); }
    .info .stat b { display: block; max-width: 100%; font-size: 18px; font-weight: 600; letter-spacing: -.3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .info .stat span { color: var(--faint); font-size: 11.5px; text-transform: uppercase; letter-spacing: .6px; }
    .info .desc { font-size: 14.5px; line-height: 1.55; color: rgba(245,245,247,.88); text-shadow: 0 1px 2px rgba(0,0,0,.35); word-break: break-word; display: flex; flex-direction: column; gap: 10px; }
    .info .desc p { margin: 0; white-space: pre-line; }
    .info .desc a { color: #9ecbff; text-decoration: none; } .info .desc a:hover { text-decoration: underline; }
    .info .desc .tchip { margin-right: 2px; }
    .info .tags { display: flex; flex-wrap: wrap; gap: 6px; }
    .info .tags span { font-size: 12.5px; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,.08); color: var(--dim); }
    .notes .note-in { margin-top: auto; }
    .notes-h .x { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; color: var(--dim); }
    .notes-h .x:hover { background: rgba(255,255,255,.1); color: #fff; }
    .notes-h .nh-r { display: flex; gap: 2px; }
    .notes-h .x[hidden], .notes[data-tab="pad"] [data-act="copyframes"] { display: none; }
    .nempty { color: var(--faint); font-size: 14px; padding: 6px 0; }
    .btn-glass .cnt { font-size: 12px; font-weight: 600; margin-left: 2px; }
    .btn-glass.txt { min-width: 52px; padding: 0 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .menu button.on { background: rgba(255,255,255,.14); color: #fff; }
    .menu .row2 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; padding: 4px; }
    .menu .row2 button { justify-content: center; }
    .notes-h { display: flex; justify-content: space-between; align-items: center; }
    .addat { font-size: 13px; color: var(--dim); font-variant-numeric: tabular-nums; }
    .note-in { display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 14px; border-radius: 14px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); }
    .note-in:focus-within { border-color: rgba(255,255,255,.35); }
    .note-in input { flex: 1; background: none; border: 0; outline: 0; font-size: 14.5px; color: var(--text); }
    .note-in input::placeholder { color: var(--faint); }
    .nrow { display: flex; align-items: baseline; gap: 14px; padding: 6px 8px; margin: 0 -8px; border-radius: 10px; font-size: 14.5px; }
    .nrow:hover { background: rgba(255,255,255,.05); }
    .nrow .tx { flex: 1; white-space: pre-line; }
    .nrow .del { opacity: 0; color: var(--faint); }
    .nrow:hover .del { opacity: 1; }
    .tchip { cursor: pointer; }
    .pstack { display: flex; flex-direction: column; gap: 14px; margin-bottom: 16px; }
    .why { font-size: 17px; font-weight: 500; line-height: 1.4; letter-spacing: -.2px; }
    .why.muted { color: var(--dim); font-size: 15px; }
    .row2 { display: flex; justify-content: space-between; font-size: 13px; color: var(--dim); }
    .row2 b { color: var(--green); font-weight: 600; }
    .row2 b.warn { color: var(--warn); }
    .track { height: 4px; border-radius: 2px; background: rgba(255,255,255,.16); overflow: hidden; }
    .track i { display: block; height: 100%; background: #fff; }
    .chap { display: grid; grid-template-columns: 64px 1fr; gap: 10px; text-align: left; padding: 9px 10px; margin: 0 -10px; border-radius: 12px; font-size: 14px; color: rgba(245,245,247,.75); }
    .chap span:first-child { color: var(--faint); font-variant-numeric: tabular-nums; }
    .chap:hover { background: rgba(255,255,255,.06); }
    .chap.on { background: rgba(255,255,255,.12); color: #fff; font-weight: 600; }
    .chap.on span:first-child { color: #FF6B81; }
    .chaps { display: flex; flex-direction: column; max-height: 340px; overflow-y: auto; overflow-x: hidden; scrollbar-width: none; padding: 0 10px; margin: 0 -10px;
      -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent); }
    .chap { margin: 0; }
    .next { display: grid; grid-template-columns: 96px 1fr; gap: 12px; align-items: center; text-align: left; }
    .next .thumb { border-radius: 10px; }
    .next b { display: block; font-size: 15px; font-weight: 600; margin-bottom: 4px; }
    .next span { font-size: 12.5px; color: var(--faint); }
    .pill { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 2021; display: flex; align-items: center; gap: 10px;
      height: 46px; padding: 0 20px; border-radius: 999px; font-size: 14px; font-weight: 500; color: #F5F5F7;
      background: rgba(30,28,26,.7); backdrop-filter: blur(40px); -webkit-backdrop-filter: blur(40px); border: 1px solid rgba(255,255,255,.22);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.25), 0 18px 50px rgba(0,0,0,.4); transition: opacity .6s, transform .6s; }
    .pill svg { color: #46D369; }
    .pill.gone { opacity: 0; transform: translate(-50%, 12px); pointer-events: none; }
    .veil { position: fixed; inset: 0; z-index: 2147483001; display: grid; place-items: center; background: rgba(0,0,0,.55); backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); animation: rise .3s; }
    .stat { display: flex; gap: 28px; } .stat div { display: flex; flex-direction: column; gap: 4px; }
    .stat b { font-size: 28px; font-weight: 600; letter-spacing: -.6px; } .stat span { font-size: 12px; color: var(--faint); text-transform: uppercase; letter-spacing: 1.2px; font-weight: 600; }
    .ytoast { position: fixed; left: 50%; bottom: 40px; z-index: 2147483002; transform: translateX(-50%); display: inline-flex; align-items: center; gap: 10px; height: 44px; padding: 0 20px 0 16px; border-radius: 22px; white-space: nowrap;
      font: 500 14px/1 var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); color: #F5F5F7;
      background: rgba(16,15,14,.78); backdrop-filter: blur(40px) saturate(180%) brightness(.85); -webkit-backdrop-filter: blur(40px) saturate(180%) brightness(.85);
      border: 1px solid rgba(255,255,255,.16); box-shadow: 0 14px 40px rgba(0,0,0,.5), inset 0 1px 0 rgba(255,255,255,.12); animation: ytIn .28s cubic-bezier(.22,.9,.24,1); }
    .ytoast[style*="top"] { bottom: auto; }
    .ytoast svg { flex: none; opacity: .85; } .ytoast span { display: block; padding-top: 1px; }
    .ytoast.out { opacity: 0; transform: translate(-50%, 6px); transition: opacity .25s, transform .25s; }
    @keyframes ytIn { from { opacity: 0; transform: translate(-50%, 8px) scale(.97); } }
    .menu { overflow-y: auto; scrollbar-width: thin; }
    .menu.spd { width: 320px; padding: 16px 16px 14px; gap: 10px; }
    .spd-top { display: flex; justify-content: space-between; align-items: baseline; }
    .spd-val { font-size: 22px; font-weight: 600; letter-spacing: -.4px; font-variant-numeric: tabular-nums; }
    .spd-range { -webkit-appearance: none; appearance: none; width: 100%; height: 6px; border-radius: 3px; margin: 8px 0 2px; cursor: pointer;
      background: linear-gradient(90deg, #fff var(--p, 20%), rgba(255,255,255,.18) var(--p, 20%)); }
    .spd-range::-webkit-slider-thumb { -webkit-appearance: none; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 2px 10px rgba(0,0,0,.4); }
    .spd-scale { display: flex; justify-content: space-between; font-size: 11px; color: var(--faint); }
    .spd-chips { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-top: 4px; }
    .menu .spd-chips button { height: 32px; padding: 0; justify-content: center; border-radius: 10px; font-size: 13px; background: rgba(255,255,255,.07); }
    .menu .spd-chips button.on { background: #fff; color: #0A0A0B; }
    .menu { position: fixed; z-index: 2147483001; min-width: 280px; padding: 8px; border-radius: 22px; background: rgba(30,28,26,.9); backdrop-filter: blur(40px); border: 1px solid rgba(255,255,255,.22); display: flex; flex-direction: column; gap: 2px; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
    .menu button { text-align: left; height: 40px; padding: 0 14px; border-radius: 12px; font-size: 14px; display: flex; align-items: center; gap: 8px; }
    .menu button:hover { background: rgba(255,255,255,.1); }
    .menu .label { padding: 8px 14px 4px; }
  `;

  const THUMB = '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>';
  const thumbSvg = (down, size = 18, fill = false) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="${down ? "transform:scaleY(-1)" : ""}">${THUMB}</svg>`;
  const CMT = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.14L4 21l1.86-5.4A8 8 0 1 1 21 12Z"/></svg>';

  // Likes and dislikes go through YouTube's own buttons (only on a click here), so the signal reaches the feed.
  function ytRate(kind) {
    const sel = kind === "like"
      ? ["like-button-view-model button", "#segmented-like-button button", "ytd-toggle-button-renderer#like-button button"]
      : ["dislike-button-view-model button", "#segmented-dislike-button button", "ytd-toggle-button-renderer#dislike-button button"];
    for (const q of sel) { const b = document.querySelector("ytd-watch-metadata " + q) || document.querySelector(q); if (b) return b; }
    return null;
  }
  const rated = (kind) => ytRate(kind)?.getAttribute("aria-pressed") === "true";
  function syncRate() {
    [H.head, H.over].forEach((h) => h && h.root.querySelectorAll("[data-act=like],[data-act=dislike]").forEach((b) => {
      const on = rated(b.dataset.act);
      if (b.classList.contains("on") === on) return;
      b.classList.toggle("on", on);
      b.innerHTML = thumbSvg(b.dataset.act === "dislike", 18, on);
    }));
  }

  function makeHost(id) {
    const host = document.createElement("div");
    host.id = id;
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="root wrap" style="position:static;inset:auto;z-index:auto"></div>`;
    ui.styleInto(root, EXTRA_CSS);
    ui.shieldKeys(host);
    root.addEventListener("click", onClick);
    root.addEventListener("keydown", onKey);
    return { host, root, el: root.querySelector(".root") };
  }

  // ---------- data ----------
  function info() {
    const id = vid();
    const title = document.querySelector("ytd-watch-metadata #title h1")?.textContent?.trim() || document.title.replace(/^\(\d+\)\s*/, "").replace(/ - YouTube$/, "");
    const chEl = document.querySelector("ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a");
    const channel = chEl?.textContent?.trim() || "";
    const href = chEl?.getAttribute("href") || "";
    const v = video();
    const d = v && isFinite(v.duration) ? v.duration : 0;
    return { id, title, channel, href, channelId: href.startsWith("/channel/") ? href.split("/")[2] : "", duration: d ? fmt(d) : "", views: "", age: "", progress: 0 };
  }

  function chapters() {
    const id = vid();
    if (chapterCache.id === id && chapterCache.list.length) return chapterCache.list;
    const toS = (t) => t.split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
    let list = [];
    document.querySelectorAll("ytd-macro-markers-list-item-renderer").forEach((m) => {
      const t = m.querySelector("#time")?.textContent?.trim();
      const title = m.querySelector("#details h4, h4")?.textContent?.trim();
      if (t && title && /^\d/.test(t)) list.push({ t: toS(t), title });
    });
    if (list.length < 2) {
      list = [];
      const cands = [...document.querySelectorAll("ytd-watch-metadata #description-inline-expander, ytd-watch-metadata #description yt-attributed-string, ytd-text-inline-expander")];
      const text = cands.map((c) => c.textContent || "").sort((a, b) => b.length - a.length)[0] || "";
      for (const line of text.split(/\n/)) {
        const m = line.match(/^\s*[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*[-–—:|.]?\s*(.{2,90})$/);
        if (m) list.push({ t: toS(m[1]), title: m[2].trim() });
      }
    }
    const seen = new Set();
    list = list.filter((c) => !seen.has(c.t) && seen.add(c.t)).sort((a, b) => a.t - b.t);
    if (list.length < 2) list = [];
    if (!list.length && YW.chapters) list = (YW.chapters.cached(id) || []).slice(); // AI chapters made from the Chapters card
    chapterCache = { id, list };
    return list;
  }

  // ---------- mounting ----------
  function ensureHosts() {
    ui.injectFonts();
    if (!H.side) { H.side = makeHost("yw-side"); document.documentElement.appendChild(H.side.host); }
    if (!H.over) { H.over = makeHost("yw-over"); document.documentElement.appendChild(H.over.host); }
    if (!H.head) H.head = makeHost("yw-head");
    if (!H.panels) H.panels = makeHost("yw-panels");
    const below = document.querySelector("ytd-watch-flexy #below");
    if (below && H.head.host.parentNode !== below) below.prepend(H.head.host);
    const sec = document.querySelector("ytd-watch-flexy #secondary-inner") || document.querySelector("ytd-watch-flexy #secondary");
    if (sec && H.panels.host.parentNode !== sec) {
      // The channel card (channel-card.js) claims the top of this column. Going in after it keeps the two scripts
      // from swapping places every second when they mount in a different order.
      const cc = [...sec.children].find((c) => c.id === "yw-chan");
      if (cc) cc.after(H.panels.host); else sec.prepend(H.panels.host);
    }
    [H.side, H.over].forEach((h) => (h.host.style.display = ""));
  }

  async function renderAll(force) {
    const id = vid();
    const [session, paths, saves, notes] = await Promise.all([store.get("session"), store.get("paths"), store.get("saves"), store.get("notes")]);
    const meta = info();
    const key = JSON.stringify([id, meta.title, meta.channel, meta.href, session && session.mood, session && session.goal, paths, saves.map((s) => s.v.id), notes[id], chapters().length]);
    renderSidebar();
    if (!force && key === renderKey) { const path = paths.find((p) => p.videos.some((v) => v.id === id)); renderPanels(session, path, path ? path.videos.findIndex((v) => v.id === id) : -1); return; }
    renderKey = key;
    const path = paths.find((p) => p.videos.some((v) => v.id === id));
    const idx = path ? path.videos.findIndex((v) => v.id === id) : -1;
    const done = path && path.done.includes(id);
    const saved = saves.some((s) => s.v.id === id);
    const items = ((notes[id] && notes[id].items) || []).slice().sort((a, b) => a.t - b.t);
    const keepInput = H.head.root.getElementById?.("nin")?.value || "";

    shell();
    H.head.root.querySelector(".hd").innerHTML = `
      <div class="head"><div style="min-width:0">
        ${!path && meta.channel && meta.href ? `<a class="kicker kch" href="${esc(meta.href)}">${esc(meta.channel)}</a>`
          : `<span class="kicker">${path ? `${esc(path.name)}  ·  Lesson ${idx + 1} of ${path.videos.length}` : esc(meta.channel || "Now playing")}</span>`}
        <h1>${esc(meta.title)}</h1>
        <div class="hmeta" id="hmeta">${hmeta.id === id ? esc(hmeta.text) : ""}</div></div>
        <div class="acts">
          ${path ? `<button class="btn-white ${done ? "done" : ""}" data-act="done">${icon("check", 18)} ${done ? "Learned" : "Mark as learned"}</button>`
                 : `<button class="btn-white" data-act="path">${icon("route", 18)} Add to path</button>`}
          <button class="btn-glass round rate ${rated("like") ? "on" : ""}" data-act="like" title="Like">${thumbSvg(false, 18, rated("like"))}</button>
          <button class="btn-glass round rate ${rated("dislike") ? "on" : ""}" data-act="dislike" title="Not for me">${thumbSvg(true, 18, rated("dislike"))}</button>
          <button class="btn-glass round ${saved ? "on" : ""}" data-act="save" title="${saved ? "Saved" : "Save for later"}" style="${saved ? "background:#fff;color:#0A0A0B" : ""}">${icon(saved ? "check" : "bookmark", 18)}</button>
          ${path ? `<button class="btn-glass round" data-act="path" title="Move to another path">${icon("route", 18)}</button>` : ""}
          <button class="btn-glass round" data-act="share" title="Copy link">${icon("share", 18)}</button>
        </div></div>`;
    H.head.root.querySelector(".nbody").innerHTML = `
        <span class="addat" id="addat"></span>
        ${items.map((it, i) => `<div class="nrow"><span class="tchip" data-act="seek" data-t="${it.t}">${fmt(it.t)}</span>${it.sketch ? `<img data-yw-sketch="${esc(it.sketch)}" alt="" style="width:96px;aspect-ratio:16/9;object-fit:cover;border-radius:8px;flex:none">` : ""}<span class="tx">${esc(it.text)}</span><button class="del" data-act="delnote" data-i="${(notes[id].items).indexOf(it)}" title="Delete">${icon("x", 14)}</button></div>`).join("")}
        <label class="note-in">${icon("plus", 16)}<input id="nin" placeholder="Note" maxlength="300"></label>`;
    loadPad(id);
    if (hmeta.id !== id) fillMeta(id);
    if (YW.sketch) YW.sketch.hydrate(H.head.el);
    const cpf = H.head.root.querySelector('[data-act="copyframes"]');
    if (cpf) cpf.hidden = !YW.sketch || !YW.sketch.copyAll || !items.some((it) => it.sketch);
    // Saved in YouTube (Watch later or a playlist) counts as saved too. One queued call per video, cached.
    if (YW.saved) YW.saved.playlists(id).then((names) => {
      const b = H.head.root.querySelector('.acts [data-act="save"]');
      if (!b || vid() !== id || !names || !names.length) return;
      b.classList.add("on"); b.style.background = "#fff"; b.style.color = "#0A0A0B";
      b.innerHTML = icon("check", 18); b.title = "Saved in " + (saved ? ["YouWatch"] : []).concat(names).join(", ");
    });
    const nin = H.head.root.getElementById("nin");
    nin.value = keepInput;
    syncPlayerLabels();
    nin.addEventListener("input", () => { if (noteT === null) noteT = video()?.currentTime || 0; });

    renderPanels(session, path, idx);
    tickUI();
  }

  let panelKey = "";
  async function renderPanels(session, path, idx) {
    const id = vid();
    const b = await ui.budget();
    const mood = YW.MOODS.find((m) => m.key === (session && session.mood));
    const sessLeft = session && session.minutes ? Math.max(0, Math.ceil(((session.minutes + (session.extraMin || 0)) * 60 - (session.watchedSec || 0)) / 60)) : null;
    const left = sessLeft === null ? b.left : Math.min(b.left, sessLeft);
    const chs = chapters();
    const pk = JSON.stringify([id, b.used, b.budget, left, session && session.goal, session && session.mood, YW.sessionActive(session), chs.length, path && path.id, idx, path && path.done.length]);
    if (pk === panelKey && H.panels.el.firstChild) return;
    panelKey = pk;
    let next = null, nextNote = "";
    if (path) { next = path.videos.slice(idx + 1).find((v) => !path.done.includes(v.id)) || null; nextNote = next ? `Lesson ${path.videos.indexOf(next) + 1}${next.duration ? "  ·  " + next.duration : ""}` : ""; }
    H.panels.el.innerHTML = `<div class="pstack">
      ${YW.sessionActive(session) ? `<div class="panel">
        <div class="label">${session.goal ? "Why you're here" : esc(mood ? mood.label : "Session")}</div>
        ${session.goal ? `<div class="why">${esc(session.goal)}</div>` : ""}
        <div class="row2"><span>${b.used} of ${b.budget} min today</span><b class="${left <= 5 ? "warn" : ""}">${left} min left</b></div>
        <div class="track"><i style="width:${Math.min(100, (b.used / b.budget) * 100)}%"></i></div>
      </div>` : ""}
      ${chs.length ? `<div class="panel"><div class="label">Chapters</div><div class="chaps">${chs.map((c, i) => `<button class="chap" data-act="seek" data-t="${c.t}" data-ci="${i}"><span>${fmt(c.t)}</span><span>${esc(c.title)}</span></button>`).join("")}</div></div>` : ""}
      ${next ? `<div class="panel"><div class="label">Up next</div>
        <button class="next" data-act="play" data-id="${esc(next.id)}"><div class="thumb"><img src="${YW.thumb(next.id)}" alt=""></div><div><b>${esc(next.title)}</b><span>${esc(nextNote)}</span></div></button>
      </div>` : ""}</div>`;
  }

  // Top-left corner: one small arrow. Hover (or /) opens a floating card with search and the app's places.
  const NAV = [["home", "Home", "home"], ["library", "Library", "route"], ["later", "Saved", "bookmark"], ["notes", "Notes", "note"], ["history", "History", "history"], ["settings", "Settings", "settings"]];
  function openTopSearch() {
    const nav = H.side && H.side.root.querySelector(".cnav"); if (!nav) return;
    const inp = nav.querySelector("input");
    nav.classList.add("pin");
    setTimeout(() => inp.focus(), 30);
  }
  YW.watchSearch = openTopSearch;
  function wireNav() {
    const nav = H.side.root.querySelector(".cnav"), inp = nav && nav.querySelector("input");
    if (!inp || inp.dataset.wired) return;
    inp.dataset.wired = "1";
    ui.suggest(inp, H.side.root.getElementById("tsug"), (q) => { location.href = "/results?search_query=" + encodeURIComponent(q); });
    ["keydown", "keypress", "keyup"].forEach((t) => inp.addEventListener(t, (e) => e.stopPropagation()));
    inp.addEventListener("keydown", (e) => { if (e.key === "Escape" && H.side.root.getElementById("tsug").hidden) { inp.value = ""; inp.blur(); nav.classList.remove("pin"); } });
    inp.addEventListener("blur", () => { if (!inp.value.trim()) setTimeout(() => nav.classList.remove("pin"), 120); });
    nav.addEventListener("mouseleave", () => { if (!inp.value.trim() && H.side.root.activeElement !== inp) nav.classList.remove("pin"); });
  }

  async function renderSidebar() {
    const st = await store.get("settings");
    const top = (st.look && st.look.nav) === "top";
    const { left, budget } = await ui.budget();
    // Home mark: the store build (YW_BUILD.cut.ytWordmark) shows YouWatch's Dot play mark, never a red play logo.
    let homeMark = `<span class="cn-dot">${YW.dotMark(18)}</span>`;
    // @cut:ytWordmark start
    if (!globalThis.YW_BUILD?.cut?.ytWordmark) homeMark = `<span class="logo">${icon("play", 10)}</span>`;
    // @cut:ytWordmark end
    const html = `<nav class="cnav">
        <button class="cn-btn" aria-label="Menu" tabindex="0">${icon("back", 18)}</button>
        <div class="cn-card">
          <button class="cn-it" data-act="home">${homeMark}Home</button>
          <label class="cn-q">${icon("search", 16)}<input id="tsq" type="search" placeholder="Search" autocomplete="off" spellcheck="false"></label>
          <div class="suggest tsug" id="tsug" hidden></div>
          ${NAV.slice(1).map(([a, l, ic]) => `<button class="cn-it" data-act="${a}">${icon(ic, 17)}${l}</button>`).join("")}
          ${top ? `<i class="cn-sep"></i><div class="label">Moods</div>${YW.MOODS.map((m) => `<button class="cn-it" data-act="mood" data-mood="${esc(m.key)}">${icon(m.icon, 17)}${esc(m.label)}</button>`).join("")}` : ""}
        </div></nav>
      <div class="tbud ${left <= 0 ? "over" : ""}" title="Time left today">${icon("clock", 15)}<b>${left > 0 ? left + " min" : "Budget used"}</b><span>of ${budget}</span></div>`;
    if (H.side.lastHtml === html) return;
    const nav = H.side.root.querySelector(".cnav");
    if (nav && (nav.matches(":focus-within") || nav.querySelector("input")?.value)) { const tb = H.side.root.querySelector(".tbud"); if (tb) tb.outerHTML = html.slice(html.indexOf('<div class="tbud')); return; } // don't wipe a query being typed
    H.side.lastHtml = html;
    H.side.el.innerHTML = html;
    wireNav();
  }

  // Updates that run every second without re-rendering.
  function tickUI() {
    const v = video();
    if (!v || !H.head) return;
    const at = H.head.root.getElementById("addat");
    if (at) at.textContent = `Saves at ${fmt(noteT !== null ? noteT : v.currentTime)}`;
    const chs = chapterCache.list;
    if (chs.length) {
      let cur = -1;
      chs.forEach((c, i) => { if (v.currentTime >= c.t) cur = i; });
      H.panels.root.querySelectorAll(".chap").forEach((b) => b.classList.toggle("on", Number(b.dataset.ci) === cur));
    }
  }

  function showPill() {
    if (H.over.root.querySelector(".pill")) return;
    const p = document.createElement("div");
    p.className = "pill wrap";
    p.innerHTML = `${icon("leaf", 17)} Calm mode  ·  comments, Shorts and autoplay are off`;
    H.over.el.appendChild(p);
    setTimeout(() => p.classList.add("gone"), 5000);
    setTimeout(() => p.remove(), 6000);
  }

  // ---------- actions ----------
  async function onClick(e) {
    const t = e.target.closest("[data-act]");
    if (!t) return;
    e.preventDefault(); e.stopPropagation();
    const a = t.dataset.act, id = vid();
    const navTo = (q) => (location.href = "/" + (q ? "?" + new URLSearchParams(q).toString() : ""));
    switch (a) {
      case "home": return navTo();
      case "mood": await store.set("lastMood", t.dataset.mood); return navTo({ yw: "home", mood: t.dataset.mood });
      case "search": return navTo({ yw: "search" });
      case "tsearch": return openTopSearch();
      case "transcript": if (notesOpen) setNotes(false); return YW.transcript && YW.transcript.toggle();
      case "library": case "notes": case "later": case "history": case "settings": return navTo({ yw: a });
      case "play": location.href = "/watch?v=" + encodeURIComponent(t.dataset.id); return;
      case "seek": { const v = video(); if (v) { v.currentTime = Number(t.dataset.t); v.play(); } return; }
      case "copyframes": {
        if (!YW.sketch || !YW.sketch.copyAll) return;
        t.disabled = true;
        try { const n = await YW.sketch.copyAll(id); toast(n ? `${n} frame${n > 1 ? "s" : ""} copied` : "No frames yet", n ? "check" : "x"); }
        catch (err) { if (YW.err) YW.err.report(err, { src: "watch", ctx: "copyframes" }); toast("Couldn't copy the frames", "x"); }
        finally { t.disabled = false; }
        return;
      }
      case "save":
        await store.update("saves", (s) => { const i = s.findIndex((x) => x.v.id === id); if (i >= 0) s.splice(i, 1); else s.push({ v: info(), savedAt: Date.now() }); });
        return renderAll(true);
      case "share":
        try { await navigator.clipboard.writeText("https://youtu.be/" + id + "?t=" + Math.floor(video()?.currentTime || 0)); toast("Link copied at " + fmt(video()?.currentTime || 0)); } catch (err) { toast("Couldn't copy the link"); }
        return;
      case "done":
        await store.update("paths", (ps) => { ps.forEach((p) => { if (p.videos.some((v) => v.id === id)) { const i = p.done.indexOf(id); if (i < 0) p.done.push(id); else p.done.splice(i, 1); } }); });
        return renderAll(true);
      case "path": return pathMenu(t);
      case "addpath": case "newpath": {
        let pid = t.dataset.pid;
        if (a === "newpath") { const n = prompt("Name the new learning path", ""); if (!n || !n.trim()) return; pid = String(Date.now()); await store.update("paths", (ps) => { ps.push({ id: pid, name: n.trim(), videos: [], done: [] }); }); }
        await store.update("paths", (ps) => { ps.forEach((p) => { if (p.id === pid) { if (!p.videos.find((v) => v.id === id)) p.videos.push(info()); } }); });
        closeMenu(); toast("Added to path"); return renderAll(true);
      }
      case "delnote":
        await store.update("notes", (n) => { if (n[id]) n[id].items.splice(Number(t.dataset.i), 1); });
        return renderAll(true);
      case "more": {
        const s = await store.get("session");
        const b = await ui.budget();
        if (b.left <= 0) await store.update("settings", (st) => { const ex = st.extra && st.extra.date === YW.today() ? st.extra.min : 0; st.extra = { date: YW.today(), min: ex + 5 }; });
        if (s && s.minutes) await store.update("session", (x) => { x.extraMin = (x.extraMin || 0) + 5; });
        stopped = false; H.over.root.querySelector(".veil")?.remove(); video()?.play(); return renderAll(true);
      }
      case "closemenu": return closeMenu();
      case "cinema": return toggleCinema();
      case "rail-sum": if (notesOpen) setNotes(false); return YW.transcript && YW.transcript.open("sum");
      case "rail-ask": if (notesOpen) setNotes(false); return YW.transcript && YW.transcript.open("qa");
      case "rail-draw": return YW.sketch && YW.sketch.open();
      case "rail-ai": return YW.ai && YW.ai.menu();
      case "rail-chapters": return YW.chapters && YW.chapters.toggle();
      case "rail-more": return railMenu(t);
      case "rail-of": {
        closeMenu();
        const more = H.over.root.querySelector(".rl-more");
        if (t.dataset.a === "speed") return speedMenu(more);
        if (t.dataset.a === "quality") return qualityMenu(more);
        return H.over.root.querySelector(`.rail [data-act="${t.dataset.a}"]`)?.click();
      }
      case "lock": return toggleLock();
      case "cc-search": return cineSearch(true);
      case "cc-eye": return H.over.root.querySelector(".cchrome")?.classList.toggle("peek");
      case "togglenotes": return setNotes(!notesOpen);
      case "like": case "dislike": {
        const yb = ytRate(a); if (!yb) { toast("Like button not ready yet", "x"); return; }
        yb.click(); setTimeout(syncRate, 250); setTimeout(syncRate, 1200); return;
      }
      case "comments": return setComments(!cmtOpen);
      case "ntab": return setTab(t.dataset.tab);
      case "rail-pad": return setNotes(!(notesOpen && notesTab === "pad"), "pad");
      case "toggleinfo": return setInfo(!infoOpen);
      case "speed": return speedMenu(t);
      case "quality": return qualityMenu(t);
      case "setrate": { const v = Number(t.dataset.v); await setRate(v); const m = H.over.root.querySelector(".menu.spd"); if (m) { const rg = m.querySelector(".spd-range"); rg.value = v; rg.dispatchEvent(new Event("input")); } return; }
      case "setq": closeMenu(); await playerApi("quality", t.dataset.v); toast(t.dataset.v === "auto" ? "Quality: Auto" : "Quality: " + qLabel(t.dataset.v)); setTimeout(syncPlayerLabels, 800); return;
    }
  }

  async function onKey(e) {
    if (e.key !== "Enter" || e.target.id !== "nin") return;
    const text = e.target.value.trim();
    if (!text) return;
    const id = vid(), m = info();
    const t = noteT !== null ? noteT : video()?.currentTime || 0;
    e.target.value = ""; noteT = null;
    await store.update("notes", (n) => {
      n[id] = n[id] || { title: m.title, channel: m.channel, items: [] };
      n[id].title = m.title; n[id].channel = m.channel; n[id].updated = Date.now();
      n[id].items.push({ t: Math.floor(t), text, at: Date.now() });
    });
    await renderAll(true);
    H.head.root.getElementById("nin")?.focus();
  }

  async function pathMenu(btn) {
    closeMenu();
    const paths = await store.get("paths");
    const r = btn.getBoundingClientRect();
    const m = document.createElement("div");
    m.className = "menu wrap";
    m.style.left = Math.min(r.left, innerWidth - 300) + "px";
    m.style.top = r.bottom + 8 + "px";
    m.innerHTML = `<div class="label">Add to learning path</div>${paths.map((p) => `<button data-act="addpath" data-pid="${p.id}">${icon("route", 15)} ${esc(p.name)}  ·  ${p.videos.length}</button>`).join("")}<button data-act="newpath">${icon("plus", 15)} New path</button>`;
    H.over.el.appendChild(m);
    setTimeout(() => document.addEventListener("click", closeMenu, { once: true }), 0);
  }
  // ---------- notes drawer shell + scratch pad ----------
  // Built once so the pad keeps its caret while the rest of the page re-renders.
  function shell() {
    if (H.head.root.querySelector(".notes")) return;
    H.head.el.innerHTML = `<div class="hd"></div>
      <div class="notes ${notesOpen ? "open" : ""}" data-tab="${notesTab}">
        <div class="notes-h"><div class="ntabs"><button data-act="ntab" data-tab="notes" class="${notesTab === "notes" ? "on" : ""}">Notes</button><button data-act="ntab" data-tab="pad" class="${notesTab === "pad" ? "on" : ""}">Pad</button></div>
          <div class="nh-r"><button class="x" data-act="copyframes" title="Copy all frames" hidden>${icon("copy", 16)}</button><button class="x" data-act="togglenotes" title="Close (N)">${icon("x", 16)}</button></div></div>
        <div class="nbody"></div>
        <div class="pbody"><textarea class="pad" id="pad" placeholder="Scratch pad" spellcheck="true"></textarea></div>
      </div>`;
    const pad = H.head.root.getElementById("pad");
    ["keydown", "keypress", "keyup"].forEach((t) => pad.addEventListener(t, (e) => e.stopPropagation()));
    pad.addEventListener("input", () => { clearTimeout(padT); padT = setTimeout(savePad, 400); });
    pad.addEventListener("blur", savePad);
  }
  let padFor = null, padT = 0;
  async function loadPad(id) {
    if (padFor === id) return;
    const pad = H.head.root.getElementById("pad"); if (!pad) return;
    if (padFor) await savePad();
    padFor = id;
    const r = await chrome.storage.local.get("pad:" + id);
    if (padFor === id) pad.value = (r["pad:" + id] && r["pad:" + id].text) || "";
  }
  async function savePad() {
    clearTimeout(padT);
    const pad = H.head && H.head.root.getElementById("pad"); if (!pad || !padFor || !chrome.runtime?.id) return;
    const k = "pad:" + padFor, text = pad.value;
    if (!text.trim()) { await chrome.storage.local.remove(k); return; }
    const m = info();
    await chrome.storage.local.set({ [k]: { text, title: m.id === padFor ? m.title : "", channel: m.id === padFor ? m.channel : "", at: Date.now() } });
  }

  // Drawers (notes, transcript) take the right column's exact place when it sits beside the player,
  // and the column steps aside while one is open. In cinema or a single-column window they float on the right.
  const CINE_PANEL = 424; // panel width + its right gap in cinema (early.css uses the same numbers)
  function dock() {
    const html = document.documentElement;
    const s = document.querySelector("ytd-watch-flexy #secondary"), p = document.querySelector("#ytd-player");
    const sr = s && s.getBoundingClientRect(), pr = p && p.getBoundingClientRect();
    const ok = isWatch() && !html.classList.contains("yw-cinema") && sr && pr && sr.width >= 280 && pr.width > 200 && sr.left >= pr.right - 2;
    html.classList.toggle("yw-dock", !!ok);
    if (ok) {
      html.style.setProperty("--yw-dk-t", Math.max(16, Math.round(pr.top)) + "px");
      html.style.setProperty("--yw-dk-r", Math.max(16, Math.round(innerWidth - sr.right)) + "px");
      html.style.setProperty("--yw-dk-w", Math.round(sr.width) + "px");
      html.style.removeProperty("--yw-dk-b");
    } else if (isWatch() && html.classList.contains("yw-cinema")) {
      // Mirrors early.css: the frame with a panel open. The panel takes its top and bottom, never shorter than 520px.
      const ar = parseFloat(html.style.getPropertyValue("--yw-ar")) || 16 / 9, c = parseFloat(html.style.getPropertyValue("--yw-cine")) || 0.75, vw = innerWidth, vh = innerHeight;
      const w = Math.min(c * vw, vw - 532, c * vh * ar, (vh - 96) * ar), h = Math.max(w / ar, Math.min(520, vh - 48));
      const cy = parseFloat(html.style.getPropertyValue("--yw-cy")) || 0;
      const top = Math.max(24, Math.min(vh - 24 - h, Math.round((vh - h) / 2 + cy)));
      html.style.setProperty("--yw-dk-t", top + "px"); html.style.setProperty("--yw-dk-b", Math.max(24, vh - top - h) + "px");
      html.style.setProperty("--yw-dk-r", "24px"); html.style.setProperty("--yw-dk-w", CINE_PANEL - 24 + "px");
    } else ["--yw-dk-t", "--yw-dk-r", "--yw-dk-w", "--yw-dk-b"].forEach((k) => html.style.removeProperty(k));
  }
  window.addEventListener("resize", () => setTimeout(dock, 60));
  // The 1 s loop only re-measures for the drawers when the page could have moved under them.
  let dockSig = "";
  function dockIfMoved() {
    const html = document.documentElement;
    const f = document.querySelector("ytd-watch-flexy");
    const sig = [innerWidth, innerHeight, Math.round(scrollY), vid(), f ? f.hasAttribute("is-two-columns_") : "-", html.className, html.style.getPropertyValue("--yw-pw"), html.style.getPropertyValue("--yw-cine"), html.style.getPropertyValue("--yw-cy")].join("|");
    if (sig === dockSig) return;
    dockSig = sig; dock();
  }

  // ---------- normal watch layout: video width, right column, corner resize ----------
  // YouWatch owns the two columns: the video takes --yw-pw, the right column takes what's left (280 to 400px)
  // and both sit centred (early.css html.yw-pfit). The default is the biggest video whose title row still fits
  // on screen with a 300px column; a corner drag picks any width in between, saved as settings.look.watchW.
  var PW_MIN = 420, SIDE_MIN = 280, SIDE_DEF = 300, COL_GAP = 24, COL_PAD = 24, COL_TOP = 16, HEAD_GAP = 14, FOOT = 16;
  var pwUser = 0, pwLoaded = false;
  function twoCol() {
    const f = document.querySelector("ytd-watch-flexy"); if (!f) return false;
    return f.hasAttribute("video-id") ? f.hasAttribute("is-two-columns_") : innerWidth >= 900; // video-id: real YouTube, not the test page
  }
  function pwBounds() {
    const cols = document.querySelector("ytd-watch-flexy #columns");
    const W = (cols ? cols.clientWidth : innerWidth) - 2 * COL_PAD - COL_GAP;
    const hd = document.querySelector("#yw-head");
    const hh = hd && hd.offsetHeight ? hd.offsetHeight : 110;
    const fitH = (innerHeight - COL_TOP - HEAD_GAP - hh - FOOT) * 16 / 9;
    const max = Math.max(PW_MIN, Math.min(W - SIDE_MIN, fitH));
    return { max, auto: Math.max(PW_MIN, Math.min(W - SIDE_DEF, fitH)) };
  }
  function fitWatch() {
    const html = document.documentElement;
    const on = isWatch() && !html.classList.contains("yw-cinema") && !html.classList.contains("yw-fs") && twoCol();
    if (on && !pwLoaded) { pwLoaded = true; store.get("settings").then((st) => { pwUser = (st.look && st.look.watchW) || 0; fitWatch(); }); }
    html.classList.toggle("yw-pfit", on);
    if (!on) { html.style.removeProperty("--yw-pw"); placeWrz(); return; }
    // The title row's height depends on the width, so settle in up to three passes.
    for (let i = 0; i < 3; i++) {
      const b = pwBounds(), w = Math.round(pwUser ? Math.min(Math.max(pwUser, PW_MIN), b.max) : b.auto) + "px";
      if (html.style.getPropertyValue("--yw-pw") === w) break;
      html.style.setProperty("--yw-pw", w);
    }
    placeWrz();
  }
  window.addEventListener("resize", () => { if (!document.documentElement.classList.contains("yw-resizing")) fitWatch(); });
  var headRO = new ResizeObserver(() => fitWatch());
  var headFor = null;
  // Performance (Nov 3): fitWatch measures the page, so the 1 s check only runs it when something it depends on moved
  // (window size, cinema/fullscreen classes, YouTube's one/two column switch). The head's own size changes reach it
  // through headRO, resizes and drags call it directly.
  let fitSig = "";
  setInterval(() => {
    if (!isWatch()) { fitSig = ""; return; }
    const h = document.querySelector("#yw-head");
    if (h && h !== headFor) { if (headFor) headRO.unobserve(headFor); headFor = h; headRO.observe(h); }
    const f = document.querySelector("ytd-watch-flexy"), html = document.documentElement;
    const sig = [innerWidth, innerHeight, vid(), html.classList.contains("yw-cinema"), html.classList.contains("yw-fs"), html.classList.contains("yw-pfit"), html.classList.contains("yw-idle"),
      f ? f.hasAttribute("is-two-columns_") : "-", f ? f.hasAttribute("video-id") : "-", html.style.getPropertyValue("--yw-pw")].join("|");
    if (sig !== fitSig) { fitSig = sig; fitWatch(); }
  }, 1000);

  function placeWrz() {
    if (!H.over) return;
    let g = H.over.root.querySelector(".pw-rz");
    const html = document.documentElement, p = document.querySelector("#ytd-player");
    if (!html.classList.contains("yw-pfit") || !p || !isWatch()) { g?.classList.remove("show", "near"); return; }
    if (!g) { g = document.createElement("span"); g.className = "pw-rz"; g.title = "Drag to resize. Double-click to reset"; H.over.el.appendChild(g); wireWrz(g); }
    const r = p.getBoundingClientRect();
    Object.assign(g.style, { left: r.right - 17 + "px", top: r.bottom - 17 + "px" });
    g.classList.toggle("show", r.bottom > 0 && r.bottom < innerHeight + 17 && !html.classList.contains("yw-idle"));
  }
  var wrzT = 0;
  function nearWrz(e, r) {
    const g = H.over && H.over.root.querySelector(".pw-rz.show"); if (!g) return;
    g.classList.toggle("near", Math.hypot(e.clientX - r.right, e.clientY - r.bottom) < 56);
    clearTimeout(wrzT); wrzT = setTimeout(() => { if (!g.classList.contains("drag")) g.classList.remove("near"); }, 1200);
  }
  function wireWrz(g) {
    g.addEventListener("dblclick", (e) => { e.preventDefault(); pwUser = 0; fitWatch(); store.update("settings", (st) => { delete st.look.watchW; }); window.dispatchEvent(new Event("resize")); });
    g.addEventListener("pointerdown", (e) => {
      const p = document.querySelector("#ytd-player"); if (!p) return;
      e.preventDefault(); e.stopPropagation();
      const w0 = p.getBoundingClientRect().width, sx = e.clientX, sy = e.clientY, html = document.documentElement;
      g.setPointerCapture(e.pointerId); g.classList.add("drag"); html.classList.add("yw-resizing");
      // The top-left corner stays put; the diagonal drag sets the width (height follows 16:9).
      const move = (ev) => { pwUser = Math.max(PW_MIN, w0 + ((ev.clientX - sx) + (ev.clientY - sy) * 16 / 9) / 2); fitWatch(); placeRail(); dock(); };
      const up = () => {
        g.classList.remove("drag"); html.classList.remove("yw-resizing"); g.removeEventListener("pointermove", move);
        const b = pwBounds(); pwUser = Math.round(Math.min(Math.max(pwUser, PW_MIN), b.max));
        // Dropped at (or past) the largest size: keep following the window instead of a fixed width.
        if (pwUser >= b.max - 4) pwUser = 0;
        fitWatch(); store.update("settings", (st) => { if (pwUser) st.look.watchW = pwUser; else delete st.look.watchW; });
        window.dispatchEvent(new Event("resize"));
      };
      g.addEventListener("pointermove", move);
      g.addEventListener("pointerup", up, { once: true }); g.addEventListener("pointercancel", up, { once: true });
    });
  }

  // ---------- comments (optional, Settings > Player) ----------
  // YouTube's own comment section, shown in the drawer slot only while open. It loads when it becomes visible,
  // and posting uses YouTube's real comment box.
  let cmtOn = false, cmtOpen = false;
  store.get("settings").then((st) => cmtSetting(!!(st.look && st.look.comments)));
  function setComments(open) {
    if (open && !cmtOn) return;
    cmtOpen = open;
    if (open) { if (notesOpen) setNotes(false); if (YW.transcript?.isOpen?.()) YW.transcript.close(); }
    dock();
    document.documentElement.classList.toggle("yw-cmt", open);
    if (open) { const c = document.querySelector("ytd-watch-flexy #comments"); if (c) { c.scrollTop = 0; setTimeout(() => window.dispatchEvent(new Event("scroll")), 200); } }
  }
  function cmtSetting(on) {
    cmtOn = on;
    H.over && H.over.root.querySelectorAll(".cmt-btn").forEach((b) => (b.style.display = on ? "" : "none"));
    if (!on && cmtOpen) setComments(false);
  }

  // ---------- notes drawer ----------
  let notesOpen = false, notesTab = "notes";
  try { notesTab = localStorage.getItem("ywNotesTab") === "pad" ? "pad" : "notes"; } catch (e) {}
  function setTab(tab) {
    notesTab = tab;
    try { localStorage.setItem("ywNotesTab", tab); } catch (e) {}
    const n = H.head && H.head.root.querySelector(".notes"); if (!n) return;
    n.dataset.tab = tab;
    n.querySelectorAll(".ntabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    if (notesOpen) setTimeout(() => H.head.root.getElementById(tab === "pad" ? "pad" : "nin")?.focus(), 60);
  }
  function setNotes(open, tab) {
    notesOpen = open;
    if (open && cmtOpen) setComments(false);
    if (tab) setTab(tab);
    dock();
    if (open && YW.transcript?.isOpen?.()) YW.transcript.close(); // one right-side drawer at a time
    const n = H.head && H.head.root.querySelector(".notes");
    if (n) n.classList.toggle("open", open);
    // In cinema the frame slides left to make room, so the drawer never covers the video or its controls.
    document.documentElement.classList.toggle("yw-notes", open);
    window.dispatchEvent(new Event("resize")); setTimeout(() => { window.dispatchEvent(new Event("resize")); placeChrome(); }, 450);
    if (open) setTimeout(() => H.head.root.getElementById(notesTab === "pad" ? "pad" : "nin")?.focus(), 200);
  }

  // ---------- info card: YouTube's description and details, on demand ----------
  let infoOpen = false;
  function linkify(text) {
    const parts = esc(text).split(/(https?:\/\/[^\s<]+|\b\d{1,2}:\d{2}(?::\d{2})?\b|#[\p{L}\d_]+)/u);
    return parts.map((p) => {
      if (/^https?:\/\//.test(p)) return `<a href="${p}" target="_blank" rel="noopener">${p.replace(/^https?:\/\/(www\.)?/, "").slice(0, 48)}${p.length > 56 ? "…" : ""}</a>`;
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(p)) { const t = p.split(":").map(Number).reduce((a, b) => a * 60 + b, 0); return `<span class="tchip" data-act="seek" data-t="${t}">${p}</span>`; }
      return p;
    }).join("");
  }
  const compact = (n) => (n ? new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n) : "");
  function since(dateStr) {
    const t = Date.parse(dateStr); if (!t) return "";
    const days = Math.floor((Date.now() - t) / 86400000);
    if (days < 1) return "Today"; if (days < 2) return "Yesterday"; if (days < 30) return days + " days ago";
    if (days < 365) return Math.floor(days / 30) + " months ago"; return Math.floor(days / 365) + " years ago";
  }
  // Upload date: relative while recent ("17 hours ago", "3 days ago"), then the calendar date.
  function uploaded(dateStr) {
    const t = Date.parse(dateStr); if (!t) return "";
    const ms = Date.now() - t, hasTime = /T\d/.test(dateStr);
    if (hasTime && ms < 3600000) return Math.max(1, Math.floor(ms / 60000)) + " min ago";
    if (hasTime && ms < 86400000) { const h = Math.floor(ms / 3600000); return h + (h === 1 ? " hour ago" : " hours ago"); }
    const days = Math.floor(ms / 86400000);
    if (days < 7) return since(dateStr);
    return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
  let hmeta = { id: null, text: "" }, hmetaTry = 0;
  async function fillMeta(id) {
    if (hmeta.pending === id) return;
    hmeta.pending = id;
    const det = (await playerApi("details")) || {};
    hmeta.pending = null;
    if (vid() !== id) return;
    if (det.id !== id || !det.published) { if (++hmetaTry < 8) setTimeout(() => fillMeta(id), 1500); return; }
    hmetaTry = 0;
    const parts = [uploaded(det.published) && "Uploaded " + uploaded(det.published), det.views ? compact(det.views) + " views" : ""].filter(Boolean);
    hmeta = { id, text: parts.join("  ·  ") };
    const el = H.head && H.head.root.getElementById("hmeta"); if (el) el.textContent = hmeta.text;
  }

  async function infoHTML(inCard) {
    const q = (sel) => document.querySelector(sel);
    const meta = info();
    // The description and counts come from the player itself: the page's own description block is hidden and often not rendered yet.
    const det = (await playerApi("details")) || {};
    const fresh = det.id === meta.id;
    const avatar = q("ytd-watch-metadata #owner #avatar img, ytd-video-owner-renderer #avatar img")?.getAttribute("src") || "";
    const subs = q("#owner-sub-count")?.textContent?.trim() || "";
    const likes = q("like-button-view-model button, #segmented-like-button button")?.getAttribute("aria-label")?.match(/[\d.,]+\s*[KMB]?/)?.[0] || "";
    const href = q("ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a")?.getAttribute("href") || (fresh && det.channelId ? "/channel/" + det.channelId : "");
    const channel = meta.channel || (fresh ? det.author : "");
    let desc = fresh ? det.desc : "";
    if (!desc) { const el = q("#description-inline-expander yt-attributed-string") || q("#description"); desc = (el?.textContent || "").replace(/\s*Show less\s*$/i, "").replace(/…\s*more\s*$/i, "").trim(); }
    desc = desc.replace(/\n{3,}/g, "\n\n").trim();
    const tags = (fresh && det.keywords && det.keywords.length ? det.keywords.map((k) => "#" + k.replace(/\s+/g, "")) : [...desc.matchAll(/#[\p{L}\d_]+/gu)].map((m) => m[0])).slice(0, 6);
    const when = fresh ? uploaded(det.published) : "";
    const mono = esc((channel || "?").trim().charAt(0).toUpperCase());
    const cc = (YW.chanCard && YW.chanCard.current && YW.chanCard.current()) || {};
    const avatarSrc = cc.thumb || (avatar && !avatar.startsWith("data:") ? avatar : "");
    const subsTxt = subs || cc.subs || "";
    return `${inCard ? "" : `<div class="ihead"><span class="label">About this video</span><button class="x" data-act="toggleinfo" title="Close (I)">${icon("x", 16)}</button></div>
      <h2>${esc(meta.title)}</h2>`}
      ${channel && !inCard ? `<a class="chan" href="${esc(href)}">${avatarSrc ? `<img src="${esc(avatarSrc)}" alt="">` : `<i class="mono">${mono}</i>`}<div><b>${esc(channel)}</b>${subsTxt ? `<span>${esc(subsTxt)}</span>` : ""}</div>${icon("chevron", 16)}</a>` : ""}
      <div class="stats"><div class="stat"><b>${esc(fresh && det.views ? compact(det.views) : "–")}</b><span>Views</span></div><div class="stat"><b>${esc(likes) || "–"}</b><span>Likes</span></div><div class="stat"><b>${esc(meta.duration) || "–"}</b><span>Length</span></div><div class="stat"><b>${esc(when) || "–"}</b><span>Uploaded</span></div></div>
      ${fresh && det.category ? `<div class="when">${esc(det.category)}</div>` : ""}
      ${desc ? `<div class="desc">${desc.split(/\n{2,}/).map((p) => `<p>${linkify(p)}</p>`).join("")}</div>` : ""}
      ${tags.length ? `<div class="tags">${tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : ""}`;
  }

  // Normal layout: the info expands the channel card in the right column. Cinema or a single-column window: overlay card.
  let infoInCard = false;
  function setInfo(open) {
    infoOpen = open;
    if (!H.over) return;
    if (!open && infoInCard) { infoInCard = false; YW.chanCard && YW.chanCard.setInfo && YW.chanCard.setInfo(null); document.documentElement.classList.remove("yw-info"); return; }
    if (open && document.documentElement.classList.contains("yw-dock") && YW.chanCard && YW.chanCard.setInfo && YW.chanCard.setInfo("")) {
      infoInCard = true;
      H.over.root.querySelector(".info")?.classList.remove("open");
      infoHTML(true).then((h) => { if (infoOpen && infoInCard) YW.chanCard.setInfo(h); });
      return;
    }
    let card = H.over.root.querySelector(".info");
    if (!card) { card = document.createElement("div"); card.className = "info wrap"; H.over.el.appendChild(card); }
    document.documentElement.classList.toggle("yw-info", open);
    if (open) { placeInfo(card); card.innerHTML = `<div class="ihead"><span class="label">About this video</span></div>`; infoHTML().then((h) => { if (infoOpen) card.innerHTML = h; }); void card.offsetWidth; }
    card.classList.toggle("open", open);
  }
  // The card floats centred over the video frame, as large as the frame allows.
  function placeInfo(card) {
    const p = document.querySelector("#ytd-player"); if (!card || !p) return;
    const r = p.getBoundingClientRect();
    const cx = r.width > 200 ? r.left + r.width / 2 : innerWidth / 2, cy = r.height > 200 ? r.top + r.height / 2 : innerHeight / 2;
    card.style.left = cx + "px"; card.style.top = Math.max(cy, 300) + "px";
    card.style.width = Math.round(Math.max(420, Math.min(720, r.width - 64))) + "px";
    card.style.maxHeight = Math.round(Math.max(420, Math.min(innerHeight - 120, r.height + 40))) + "px";
  }
  window.addEventListener("resize", () => { if (infoOpen && H.over) placeInfo(H.over.root.querySelector(".info")); });
  document.addEventListener("pointerdown", (e) => {
    if (!infoOpen || !H.over || infoInCard) return;
    const path = e.composedPath();
    if (path.some((n) => n.classList && (n.classList.contains("info") || n.dataset?.act === "toggleinfo" || n.dataset?.act === "rl-info"))) return;
    setInfo(false);
  }, true);

  // ---------- speed & quality (through the player's own API, see main.js) ----------
  let reqN = 0;
  function playerApi(req, v) {
    return new Promise((resolve) => {
      const id = "yw" + ++reqN;
      const on = (e) => { if (e.source === window && e.data && e.data.ywRes === id) { window.removeEventListener("message", on); resolve(e.data.res); } };
      window.addEventListener("message", on);
      window.postMessage({ ywReq: req, id, v }, "*");
      setTimeout(() => { window.removeEventListener("message", on); resolve(null); }, 1500);
    });
  }
  const Q = { auto: "Auto", unknown: "Auto", tiny: "144p", small: "240p", medium: "360p", large: "480p", hd720: "720p", hd1080: "1080p", hd1440: "1440p", hd2160: "4K", highres: "8K" };
  const qLabel = (q) => Q[q] || q;
  async function syncPlayerLabels() {
    const i = await playerApi("info");
    if (!i || !H.head) return;
    const s = H.head.root.getElementById("spd"), q = H.head.root.getElementById("qlt");
    const rate = Number((video()?.playbackRate || i.rate || 1).toFixed(2));
    if (s) s.textContent = rate + "×";
    if (q) q.textContent = qLabel(i.quality) || "Auto";
    const rs = H.over && H.over.root.getElementById("rl-spd"), rq = H.over && H.over.root.getElementById("rl-qlt");
    if (rs) rs.textContent = rate + "×";
    if (rq) rq.textContent = qLabel(i.quality) || "Auto";
    const cs = H.over && H.over.root.getElementById("cc-spd"), cq = H.over && H.over.root.getElementById("cc-qlt");
    if (cs) cs.textContent = rate + "×";
    if (cq) cq.textContent = qLabel(i.quality) || "Auto";
  }
  function placeMenu(btn, html) {
    closeMenu();
    const r = btn.getBoundingClientRect();
    const m = document.createElement("div");
    m.className = "menu wrap";
    m.innerHTML = html;
    m.style.visibility = "hidden"; m.style.left = "0px"; m.style.top = "0px";
    H.over.el.appendChild(m);
    // Bounds: the cinema frame when it's on, otherwise the window. The menu lines up with the button's right edge.
    const cine = document.documentElement.classList.contains("yw-cinema") && document.querySelector("#ytd-player");
    const fr = cine ? cine.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const pad = 12, gap = 10;
    const maxH = Math.max(160, Math.max(fr.bottom - r.bottom, r.top - fr.top) - gap - pad);
    m.style.maxHeight = maxH + "px";
    const w = m.offsetWidth, h = Math.min(m.offsetHeight, maxH);
    const left = Math.max(fr.left + pad, Math.min(r.right - w, fr.right - w - pad));
    const below = r.bottom + gap + h <= fr.bottom - pad;
    m.style.left = left + "px";
    m.style.top = (below ? r.bottom + gap : Math.max(fr.top + pad, r.top - gap - h)) + "px";
    m.style.transformOrigin = below ? "top right" : "bottom right";
    m.style.visibility = "";
    const off = (e) => { if (!e.composedPath().includes(m) && !e.composedPath().includes(btn)) { closeMenu(); document.removeEventListener("pointerdown", off, true); document.removeEventListener("keydown", esc2, true); } };
    setTimeout(() => document.addEventListener("pointerdown", off, true), 0);
    const esc2 = (e) => { if (e.key === "Escape") { closeMenu(); document.removeEventListener("keydown", esc2, true); document.removeEventListener("pointerdown", off, true); } };
    document.addEventListener("keydown", esc2, true);
    return m;
  }
  // YouTube's API only takes its preset rates, so custom values also go straight to the <video>.
  async function setRate(v) {
    await playerApi("rate", v);
    const el = video(); if (el && Math.abs(el.playbackRate - v) > 0.001) el.playbackRate = v;
    syncPlayerLabels();
  }
  async function speedMenu(btn) {
    const i = (await playerApi("info")) || {};
    const rates = (i.rates && i.rates.length ? i.rates : [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]).filter((r) => r >= 0.5 && r <= 2.5);
    const cur = video()?.playbackRate || i.rate || 1;
    const m = placeMenu(btn, `<div class="spd-top"><span class="label" style="padding:0">Playback speed</span><b class="spd-val">${cur.toFixed(2).replace(/\.?0+$/, "")}×</b></div>
      <input class="spd-range" type="range" min="0.25" max="4" step="0.05" value="${cur}">
      <div class="spd-scale"><span>0.25×</span><span>1×</span><span>2×</span><span>4×</span></div>
      <div class="spd-chips">${[0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => `<button class="${Math.abs(r - cur) < 0.01 ? "on" : ""}" data-act="setrate" data-v="${r}">${r}×</button>`).join("")}</div>`);
    m.classList.add("spd");
    const range = m.querySelector(".spd-range"), val = m.querySelector(".spd-val");
    const paint = (v) => { range.style.setProperty("--p", ((v - 0.25) / 3.75 * 100).toFixed(1) + "%"); val.textContent = Number(v).toFixed(2).replace(/\.?0+$/, "") + "×"; m.querySelectorAll(".spd-chips button").forEach((b) => b.classList.toggle("on", Math.abs(Number(b.dataset.v) - v) < 0.01)); };
    paint(cur);
    range.addEventListener("input", () => { const v = Number(range.value); paint(v); setRate(v); });
    ui.shieldKeys(m);
  }
  async function qualityMenu(btn) {
    const i = (await playerApi("info")) || {};
    const levels = (i.levels || []).filter((l) => l !== "auto");
    placeMenu(btn, `<div class="label">Quality</div>${levels.length ? levels.map((l) => `<button class="${l === i.quality ? "on" : ""}" data-act="setq" data-v="${l}">${l === i.quality ? icon("check", 15) : `<span style="width:15px"></span>`} ${qLabel(l)}${/hd1080|hd1440|hd2160|highres/.test(l) ? `<span class="label" style="margin-left:auto;padding:0">HD</span>` : ""}</button>`).join("") : `<div class="label">Not available yet. Try again in a second.</div>`}<button data-act="setq" data-v="auto">${icon("refresh", 15)} Auto</button>`);
  }

  function closeMenu() { H.over && H.over.root.querySelectorAll(".menu").forEach((m) => m.remove()); }

  function toast(msg, ic = "check") {
    H.over.root.querySelectorAll(".ytoast").forEach((x) => x.remove());
    const t = document.createElement("div");
    t.className = "ytoast wrap";
    t.innerHTML = `${icon(ic, 16)}<span>${esc(msg)}</span>`;
    const p = document.querySelector("#ytd-player")?.getBoundingClientRect();
    if (p && p.width) { t.style.left = p.left + p.width / 2 + "px"; t.style.top = p.bottom - 72 + "px"; }
    H.over.el.appendChild(t);
    setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 260); }, 2200);
  }

  // The cinema frame takes the picture's own shape (2.39:1 films, 4:3, vertical), so there are no black bars.
  // Many uploads bake the bars into a 16:9 stream, so we also look for rows/columns that stay black
  // across several frames and treat them as matte. Only bars that never change count, so dark scenes are safe.
  // Decided once per video, then locked: a quick burst of samples in the first seconds, never re-measured
  // during playback (quality switches and dark scenes used to make the frame jump).
  // Fullscreen cinema, U key: cycles the frame through fill-the-screen and fixed ratios (picture zoomed to cover,
  // sides or top cropped), then back to the video's own shape. No setting; it resets on exit and on the next video.
  // Fullscreen cinema, U key: the frame stays as it is and the picture inside zooms, assuming the film's real shape
  // is the step's ratio (bars baked into the stream get cropped off). Cycles 1.85, 2:1, 21:9, 2.39:1, then off.
  // GPU scale only, no setting; resets on fullscreen exit and on the next video.
  const fit = { i: 0 };
  const FITS = [["Original"], ["Zoom 1.85:1", 1.85], ["Zoom 2:1", 2], ["Zoom 21:9", 21 / 9], ["Zoom 2.39:1", 2.39]];
  function cycleFit(reset) {
    const html = document.documentElement;
    const next = reset ? 0 : (fit.i + 1) % FITS.length;
    if (!next && !fit.i) return;
    fit.i = next;
    html.classList.toggle("yw-fitcover", !!next);
    const v = document.querySelector("#movie_player video.html5-main-video"), p = document.querySelector("#ytd-player");
    if (next && v && p) {
      const r = p.getBoundingClientRect(), F = r.width / r.height, S = v.videoWidth ? v.videoWidth / v.videoHeight : 16 / 9, C = FITS[next][1];
      const sw = S >= F ? F : S, sh = S >= F ? F / S : 1;           // stream drawn (contain) inside a frame of F x 1
      const cw = C >= S ? sw : sh * C, ch = C >= S ? sw / C : sh;    // the film inside the stream, bars removed
      html.style.setProperty("--yw-fz", Math.max(1, F / cw, 1 / ch).toFixed(4));
    } else html.style.removeProperty("--yw-fz");
    if (!reset) toast(FITS[next][0], "expand");
  }
  const matte = { src: "", top: Infinity, side: Infinity, n: 0, tries: 0, timer: 0, locked: false, ar: "" };
  const cv = document.createElement("canvas"); cv.width = 160; cv.height = 90;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  function sampleMatte(v) {
    matte.tries++;
    try {
      cx.drawImage(v, 0, 0, 160, 90);
      const d = cx.getImageData(0, 0, 160, 90).data;
      const lum = (x, y) => { const i = (y * 160 + x) * 4; return Math.max(d[i], d[i + 1], d[i + 2]); };
      // A real letterbox is near pure black and the same on both sides. Dark scenes are not mattes.
      const rowDark = (y) => { for (let x = 0; x < 160; x += 2) if (lum(x, y) > 14) return false; return true; };
      const colDark = (x) => { for (let y = 0; y < 90; y += 2) if (lum(x, y) > 14) return false; return true; };
      let t = 0; while (t < 40 && rowDark(t)) t++;
      let b = 0; while (b < 40 && rowDark(89 - b)) b++;
      let l = 0; while (l < 70 && colDark(l)) l++;
      let r = 0; while (r < 70 && colDark(159 - r)) r++;
      if (t >= 40 && l >= 70) return; // fully black frame (fade): no information
      matte.top = Math.min(matte.top, Math.abs(t - b) <= 2 ? Math.min(t, b) : 0);
      matte.side = Math.min(matte.side, Math.abs(l - r) <= 2 ? Math.min(l, r) : 0); matte.n++;
    } catch { matte.n = 99; matte.top = matte.side = 0; }
  }
  function applyAspect(v) {
    const top = matte.top !== Infinity && matte.top / 90 > 0.03 ? matte.top / 90 : 0;
    const side = matte.side !== Infinity && matte.side / 160 > 0.03 ? matte.side / 160 : 0;
    const ar = Math.min(3, Math.max(0.5, (v.videoWidth * (1 - 2 * side)) / (v.videoHeight * (1 - 2 * top)))).toFixed(3);
    const html = document.documentElement;
    html.classList.toggle("yw-matte", !!(top || side));
    if (html.style.getPropertyValue("--yw-ar") === ar) return;
    html.style.setProperty("--yw-ar", ar);
    dock(); window.dispatchEvent(new Event("resize"));
  }
  function syncAspect() {
    const v = document.querySelector("#movie_player video.html5-main-video");
    if (!v || !v.videoWidth || !v.videoHeight) return;
    if (matte.src !== v.src) { clearTimeout(matte.timer); Object.assign(matte, { src: v.src, top: Infinity, side: Infinity, n: 0, tries: 0, timer: 0, locked: false }); }
    if (matte.locked) return;
    if (matte.n >= 8 || matte.tries >= 20) { matte.locked = true; applyAspect(v); return; }
    if (!v.paused && !matte.timer) matte.timer = setTimeout(() => { matte.timer = 0; sampleMatte(v); syncAspect(); }, 350);
    if (!matte.n && !document.documentElement.style.getPropertyValue("--yw-ar")) applyAspect(v); // stream shape until decided
  }
  ["loadedmetadata", "playing"].forEach((t) => document.addEventListener(t, (e) => { if (e.target && e.target.tagName === "VIDEO") syncAspect(); }, true));

  function toggleCinema(force) {
    const html = document.documentElement;
    const on = force !== undefined ? force : !html.classList.contains("yw-cinema");
    if (on && infoOpen) setInfo(false);
    html.classList.toggle("yw-cinema", on);
    fitWatch();
    if (!on) { html.classList.remove("yw-locked", "yw-idle"); clearTimeout(idleTimer); cineSearch(false); }
    else { syncAspect(); store.get("settings").then((st) => { html.style.setProperty("--yw-cine", String((st.look.cineSize || 75) / 100)); dock(); setTimeout(() => loadCinePos(st.look), 60); }); wake(); }
    dock();
    window.dispatchEvent(new Event("resize")); // let YouTube resize the player to its new frame
    setTimeout(() => window.dispatchEvent(new Event("resize")), 300);
    renderCinemaBar();
  }

  // Search from cinema: the search button expands in place into a field in the top bar; suggestions drop below it.
  function cineSearch(open) {
    const old = H.over && H.over.root.querySelector(".csearch");
    const bar = H.over && H.over.root.querySelector(".cchrome");
    if (!open || locked()) { old?.remove(); bar?.classList.remove("srch"); return; }
    if (old) { old.querySelector("input").focus(); return; }
    const p = document.querySelector("#ytd-player"); if (!p) return;
    const r = p.getBoundingClientRect();
    const sb = bar && bar.querySelector('[data-act="cc-search"]');
    const br = sb ? sb.getBoundingClientRect() : { left: r.left + 70, top: r.top + 18 };
    const box = document.createElement("div"); box.className = "csearch wrap";
    box.innerHTML = `<label class="cn-q">${icon("search", 16)}<input type="search" placeholder="Search YouTube" autocomplete="off" spellcheck="false" aria-label="Search YouTube"><button type="button" class="cs-x" title="Close">${icon("x", 14)}</button></label><div class="suggest" hidden></div>`;
    const w = Math.max(240, Math.min(460, r.right - 260 - br.left));
    Object.assign(box.style, { left: br.left + "px", top: br.top + "px", width: w + "px" });
    H.over.el.appendChild(box);
    bar?.classList.add("srch");
    box.querySelector(".cs-x").addEventListener("click", () => cineSearch(false));
    const inp = box.querySelector("input");
    ui.suggest(inp, box.querySelector(".suggest"), (q) => { location.href = "/results?search_query=" + encodeURIComponent(q); });
    ["keydown", "keypress", "keyup"].forEach((t) => inp.addEventListener(t, (e) => e.stopPropagation()));
    inp.addEventListener("keydown", (e) => { if (e.key === "Escape" && box.querySelector(".suggest").hidden) cineSearch(false); });
    const away = (e) => { if (!e.composedPath().includes(box) && !e.composedPath().some((x) => x.dataset && x.dataset.act === "cc-search")) { cineSearch(false); document.removeEventListener("pointerdown", away, true); } };
    document.addEventListener("pointerdown", away, true);
    setTimeout(() => inp.focus(), 30);
  }

  // Lock hides YouTube's hover controls in cinema; idle hides our bar and the cursor after 5 s.
  const locked = () => document.documentElement.classList.contains("yw-locked");
  function toggleLock() {
    if (!document.documentElement.classList.contains("yw-cinema")) return;
    document.documentElement.classList.toggle("yw-locked");
    cineSearch(false);
    toast(locked() ? "Controls locked. Keyboard still works, X unlocks" : "Controls unlocked", locked() ? "lock" : "unlock");
    renderCinemaBar(); wake();
    window.dispatchEvent(new Event("resize"));
  }
  let idleTimer = null;
  function wake() {
    const html = document.documentElement;
    html.classList.remove("yw-idle");
    placeChrome(); placeRail();
    clearTimeout(idleTimer);
    if (!html.classList.contains("yw-cinema")) return;
    idleTimer = setTimeout(() => {
      html.classList.add("yw-idle");
      placeChrome(); placeRail();
    }, locked() ? 3000 : 5000);
  }
  ["mousemove", "mousedown", "keydown", "wheel"].forEach((t) => document.addEventListener(t, () => { if (document.documentElement.classList.contains("yw-cinema")) wake(); }, { passive: true, capture: true }));

  // Cinema chrome lives on the frame itself and only shows while the pointer is over it:
  // eye (title + time left) top-left, lock + exit top-right, notes just outside the right edge.
  let overFrame = false;
  async function renderCinemaBar() {
    const html = document.documentElement;
    let c = H.over.root.querySelector(".cchrome");
    if (!html.classList.contains("yw-cinema")) { c?.remove(); return; }
    const b = await ui.budget();
    const key = [info().title, b.left, locked()].join("|");
    if (!c) { c = document.createElement("div"); c.className = "cchrome wrap"; H.over.el.appendChild(c); }
    c.classList.toggle("lk", locked());
    if (c.dataset.key !== key) {
      c.dataset.key = key;
      c.innerHTML = `<div class="cc-tl"><button class="cc-btn" data-act="home" title="Home">${icon("back", 17)}</button><button class="cc-btn" data-act="cc-search" title="Search">${icon("search", 17)}</button><button class="cc-btn" data-act="cc-eye" title="Title and time">${icon("eye", 17)}</button>
          <div class="cc-title"><b>${esc(info().title)}</b><span class="${b.left <= 5 ? "warn" : ""}">${b.left} min left today</span></div></div>
        <div class="cc-tr"><button class="cc-btn txt" data-act="speed" id="cc-spd" title="Playback speed (E)">Speed</button>
          <button class="cc-btn txt" data-act="quality" id="cc-qlt" title="Quality (Q)">Quality</button>
          <button class="cc-btn ${locked() ? "on" : ""}" data-act="lock" title="${locked() ? "Unlock controls (X)" : "Lock controls (X)"}">${icon(locked() ? "lock" : "unlock", 16)}</button>
          <button class="cc-btn" data-act="cinema" title="Exit cinema (R)">${icon("x", 17)}</button></div>
        ${["tl", "tr", "bl", "br"].map((k) => `<span class="cc-rz ${k}" title="Drag to resize. Double-click to reset. [ and ] also work"></span>`).join("")}
        <span class="cc-grab" title="Drag to move. Double-click to centre"><i></i></span>`;
      c.querySelectorAll(".cc-rz").forEach(wireResize);
      wireMove(c.querySelector(".cc-grab"));
      syncPlayerLabels();
    }
    placeChrome();
  }
  // Frame size: drag a corner (scales from the centre, keeps the video's shape), [ and ] nudge, double-click resets.
  // Fullscreen has no rail or panels beside the frame, so it can grow to the screen edges.
  const CINE_MIN = 0.4, cineMax = () => (document.documentElement.classList.contains("yw-fs") ? 1 : 0.98);
  const cineNow = () => parseFloat(document.documentElement.style.getPropertyValue("--yw-cine")) || 0.75;
  let cineSave = 0;
  function setCine(v, save = true) {
    v = Math.min(cineMax(), Math.max(CINE_MIN, v));
    document.documentElement.style.setProperty("--yw-cine", v.toFixed(3));
    placeChrome(); dock();
    clearTimeout(cineSave);
    if (save) cineSave = setTimeout(() => { store.update("settings", (st) => { st.look.cineSize = Math.round(v * 100); }); window.dispatchEvent(new Event("resize")); }, 250);
  }
  // Corner handles stay hidden; only the one under the pointer fades in, and it fades out 1 s after the mouse stops.
  let rzTimer = 0;
  function nearCorner(e, r) {
    const c = H.over && H.over.root.querySelector(".cchrome"); if (!c) return;
    const pts = { tl: [r.left, r.top], tr: [r.right, r.top], bl: [r.left, r.bottom], br: [r.right, r.bottom] };
    c.querySelectorAll(".cc-rz").forEach((h) => {
      const k = ["tl", "tr", "bl", "br"].find((x) => h.classList.contains(x));
      const [x, y] = pts[k];
      h.classList.toggle("near", Math.hypot(e.clientX - x, e.clientY - y) < 48);
    });
    clearTimeout(rzTimer);
    rzTimer = setTimeout(() => c.querySelectorAll(".cc-rz.near:not(.drag)").forEach((h) => h.classList.remove("near")), 1000);
  }
  function wireResize(h) {
    h.addEventListener("dblclick", (e) => { e.preventDefault(); setCine(0.75); toast("Frame size reset", "expand"); });
    h.addEventListener("pointerdown", (e) => {
      const p = document.querySelector("#ytd-player"); if (!p) return;
      e.preventDefault(); e.stopPropagation();
      const r = p.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const d0 = Math.hypot(e.clientX - cx, e.clientY - cy) || 1, c0 = cineNow();
      h.setPointerCapture(e.pointerId); h.classList.add("drag");
      document.documentElement.classList.add("yw-resizing");
      const move = (ev) => setCine(c0 * (Math.hypot(ev.clientX - cx, ev.clientY - cy) / d0), false);
      const up = () => { h.classList.remove("drag"); document.documentElement.classList.remove("yw-resizing"); h.removeEventListener("pointermove", move); setCine(cineNow()); };
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up, { once: true }); h.addEventListener("pointercancel", up, { once: true });
    });
  }
  // Frame position: the bar under the frame drags it anywhere on screen; it snaps back to the middle line when
  // dropped near it, never leaves the window, and is remembered. Double-click the bar to centre it.
  const SNAP = 36;
  const cinePos = () => { const st = document.documentElement.style; return [parseFloat(st.getPropertyValue("--yw-cx")) || 0, parseFloat(st.getPropertyValue("--yw-cy")) || 0]; };
  function setCinePos(x, y, save) {
    const html = document.documentElement, p = document.querySelector("#ytd-player"); if (!p) return;
    const w = p.offsetWidth, h = p.offsetHeight, panel = /\byw-(notes|txopen|cmt)\b/.test(html.className) && !locked();
    const mx = Math.max(0, (innerWidth - w) / 2 - 16), my = Math.max(0, (innerHeight - h) / 2 - 40);
    if (!panel) x = Math.max(-mx, Math.min(mx, x)); // with a panel open the frame's left is fixed (early.css), so x is kept for later
    y = Math.max(-my, Math.min(my, y));
    if (save) { if (Math.abs(x) < SNAP && !panel) x = 0; if (Math.abs(y) < SNAP) y = 0; }
    html.style.setProperty("--yw-cx", Math.round(x) + "px"); html.style.setProperty("--yw-cy", Math.round(y) + "px");
    placeChrome(); placeRail();
    if (save) { dock(); store.update("settings", (st) => { st.look.cinePos = x || y ? [+(x / innerWidth).toFixed(4), +(y / innerHeight).toFixed(4)] : null; }); window.dispatchEvent(new Event("resize")); }
  }
  function loadCinePos(look) { const v = look && look.cinePos; setCinePos(v ? v[0] * innerWidth : 0, v ? v[1] * innerHeight : 0, false); }
  function wireMove(g) {
    if (!g) return;
    g.addEventListener("dblclick", (e) => { e.preventDefault(); setCinePos(0, 0, true); });
    g.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      const [x0, y0] = cinePos(), sx = e.clientX, sy = e.clientY;
      g.setPointerCapture(e.pointerId); g.classList.add("drag"); document.documentElement.classList.add("yw-resizing");
      const move = (ev) => setCinePos(x0 + ev.clientX - sx, y0 + ev.clientY - sy, false);
      const up = () => { g.classList.remove("drag"); document.documentElement.classList.remove("yw-resizing"); g.removeEventListener("pointermove", move); const [x, y] = cinePos(); setCinePos(x, y, true); };
      g.addEventListener("pointermove", move);
      g.addEventListener("pointerup", up, { once: true }); g.addEventListener("pointercancel", up, { once: true });
    });
  }
  window.addEventListener("resize", () => { if (document.documentElement.classList.contains("yw-cinema") && !document.documentElement.classList.contains("yw-resizing")) setTimeout(() => { const [x, y] = cinePos(); if (x || y) setCinePos(x, y, false); }, 80); });

  // One tool rail on the right edge of the frame, in both modes. In cinema it sits just outside the frame
  // and drops the player buttons the cinema bar already has.
  function railHTML() {
    const b = (act, ic, tip, extra = "") => `<button class="cc-btn ${extra}" data-act="${act}" data-tip="${tip}">${icon(ic, 18)}</button>`;
    return `${b("togglenotes", "note", "Notes · N")}
      ${b("rail-pad", "menu", "Pad")}
      ${b("transcript", "transcript", "Transcript · ⇧T")}
      ${b("rail-sum", "sparkle", "Summary")}
      ${b("rail-ask", "chat", "Ask")}
      ${YW.sketch ? b("rail-draw", "pen", "Draw on frame · B") : ""}
      ${YW.ai ? `<button class="cc-btn yw-ai-btn" data-act="rail-ai" data-tip="AI tools">${YW.ai.icon("ai", 18)}</button>` : ""}
      ${YW.chapters ? `<button class="cc-btn yw-ch-btn" data-act="rail-chapters" data-tip="Chapters">${YW.chapters.icon("chapters", 18)}</button>` : ""}
      <button class="cc-btn cmt-btn" data-act="comments" data-tip="Comments" style="${cmtOn ? "" : "display:none"}">${CMT}</button>
      <i class="sep co"></i>
      <button class="cc-btn rate co" data-act="like" data-tip="Like">${thumbSvg(false)}</button>
      <button class="cc-btn rate co" data-act="dislike" data-tip="Not for me">${thumbSvg(true)}</button>
      <i class="sep nm"></i>
      ${b("toggleinfo", "info", "About · I", "nm")}
      <button class="cc-btn mini nm" data-act="speed" id="rl-spd" data-tip="Speed · E">1×</button>
      <button class="cc-btn mini nm" data-act="quality" id="rl-qlt" data-tip="Quality · Q">Auto</button>
      ${b("cinema", "tv", "Room cinema · R", "nm")}
      <button class="cc-btn rl-more" data-act="rail-more" data-tip="More" style="display:none">${MORE_SVG}</button>`;
  }
  var MORE_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></svg>`;
  // Fits the rail into `room` px of height: full size if it fits, then compact buttons, then the last visible
  // tools fold into the ⋯ menu one by one. Only re-measures when the room or the mode changes.
  var railKey = "";
  function fitRail(rl, room) {
    const key = [Math.round(room), rl.className.replace(/\b(show|sm)\b/g, ""), cmtOn, rl.children.length].join("|");
    if (key === railKey) return;
    railKey = key;
    const more = rl.querySelector(".rl-more");
    rl.querySelectorAll(".of").forEach((x) => x.classList.remove("of"));
    rl.querySelectorAll(".sep").forEach((x) => (x.style.display = ""));
    more.style.display = "none"; rl.classList.remove("sm");
    if (rl.offsetHeight <= room) return;
    rl.classList.add("sm");
    if (rl.offsetHeight <= room) return;
    more.style.display = "";
    const tools = [...rl.querySelectorAll(".cc-btn:not(.rl-more)")].filter((x) => x.offsetParent && getComputedStyle(x).display !== "none");
    for (let i = tools.length - 1; i > 0 && rl.offsetHeight > room; i--) {
      tools[i].classList.add("of");
      // A divider with nothing visible after it goes too.
      [...rl.querySelectorAll(".sep")].forEach((sp) => { let n = sp.nextElementSibling; while (n && (n.classList.contains("of") || getComputedStyle(n).display === "none")) n = n.nextElementSibling; sp.style.display = !n || n === more || n.classList.contains("sep") ? "none" : ""; });
    }
  }
  function railMenu(btn) {
    const rl = btn.closest(".rail"); if (!rl) return;
    const items = [...rl.querySelectorAll(".cc-btn.of")];
    if (!items.length) return;
    const m = placeMenu(btn, items.map((x) => {
      const ic = x.querySelector("svg") ? x.querySelector("svg").outerHTML : "";
      const tip = (x.dataset.tip || "").split(" · ");
      const val = x.classList.contains("mini") ? `<b>${esc(x.textContent.trim())}</b>` : tip[1] ? `<b>${esc(tip[1])}</b>` : "";
      return `<button data-act="rail-of" data-a="${esc(x.dataset.act)}">${ic || `<span style="width:18px"></span>`}<span>${esc(tip[0])}</span>${val}</button>`;
    }).join(""));
    m.classList.add("rl-menu");
    // Opens to the left of the rail, never past the window edges.
    const r = btn.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.max(12, rl.getBoundingClientRect().left - 10 - w) + "px";
    m.style.top = Math.max(12, Math.min(innerHeight - h - 12, r.bottom - h)) + "px";
    m.style.transformOrigin = "bottom right";
  }
  function placeRail() {
    if (!H.over || !isWatch()) return;
    let rl = H.over.root.querySelector(".rail");
    if (!rl) { rl = document.createElement("div"); rl.className = "rail wrap"; rl.innerHTML = railHTML(); H.over.el.appendChild(rl); syncPlayerLabels(); }
    const p = document.querySelector("#ytd-player"); if (!p) return;
    const html = document.documentElement, cine = html.classList.contains("yw-cinema");
    rl.classList.toggle("cine", cine);
    rl.classList.toggle("ai", !!(YW.ai && YW.ai.enabled()));
    const r = p.getBoundingClientRect();
    // Vertical room: inside the frame (normal page) or the window (cinema), 12px clear at both ends.
    const vTop = cine ? 12 : Math.max(12, r.top + 12), vBot = cine ? innerHeight - 12 : Math.min(innerHeight - 12, r.bottom - 12);
    fitRail(rl, Math.max(120, vBot - vTop));
    const w = rl.offsetWidth || 60, h = rl.offsetHeight || 200;
    const panel = cine && !locked() && /\byw-(notes|txopen|cmt)\b/.test(html.className);
    const room = panel ? innerWidth - CINE_PANEL - 14 : innerWidth - 14; // a panel's left edge, or the screen edge
    rl.style.left = (cine ? Math.max(8, Math.min(r.right + 18, room - w)) : r.right - w - 16) + "px";
    rl.style.top = Math.max(vTop, Math.min(vBot - h, r.top + r.height / 2 - h / 2)) + "px";
    const hidden = locked() || html.classList.contains("yw-idle") || html.classList.contains("yw-fs") || document.fullscreenElement || r.bottom < 60;
    rl.classList.toggle("show", overFrame && !hidden);
  }
  function placeChrome() {
    const c = H.over && H.over.root.querySelector(".cchrome");
    const p = document.querySelector("#ytd-player");
    if (!c || !p) return;
    const r = p.getBoundingClientRect();
    Object.assign(c.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    c.classList.toggle("fs", document.documentElement.classList.contains("yw-fs"));
    c.classList.toggle("show", (overFrame || locked()) && !document.documentElement.classList.contains("yw-idle"));
  }
  // Performance (Nov 3): mouse moves fire up to 120 times a second, and each one measured the player (a forced layout
  // on YouTube's large page). Now the last position is handled once per frame.
  let moveE = null, moveRaf = 0;
  function onMove() {
    moveRaf = 0;
    const e = moveE; moveE = null;
    if (!e || !isWatch()) return;
    const p = document.querySelector("#ytd-player"); if (!p) return;
    const r = p.getBoundingClientRect(), m = document.documentElement.classList.contains("yw-cinema") ? 90 : 10;
    const inside = e.clientX > r.left - m && e.clientX < r.right + m && e.clientY > r.top - m && e.clientY < r.bottom + m;
    if (inside !== overFrame) { overFrame = inside; placeChrome(); placeRail(); }
    nearCorner(e, r); nearWrz(e, r);
  }
  document.addEventListener("mousemove", (e) => {
    if (!isWatch()) return;
    moveE = { clientX: e.clientX, clientY: e.clientY };
    if (!moveRaf) moveRaf = requestAnimationFrame(onMove);
  }, { passive: true });
  window.addEventListener("resize", () => setTimeout(() => { placeChrome(); placeRail(); }, 50));
  // YouTube sizes its controls and seek bar on window resize. When the player box changes for any reason
  // (a drawer opens or closes, a corner drag, lock), tell it once the size has settled.
  let roFor = null, roT = 0, roLast = "";
  const ro = new ResizeObserver(() => {
    clearTimeout(roT);
    roT = setTimeout(() => {
      const p = document.querySelector("#ytd-player"); if (!p) return;
      const k = Math.round(p.offsetWidth) + "x" + Math.round(p.offsetHeight);
      if (k === roLast) return;
      roLast = k; window.dispatchEvent(new Event("resize"));
    }, 160);
  });
  setInterval(() => { const p = isWatch() && document.querySelector("#ytd-player"); if (p && p !== roFor) { if (roFor) ro.unobserve(roFor); roFor = p; ro.observe(p); } }, 1000);
  let railRaf = 0; // every scroll in the page (capture) lands here: place the rail at most once per frame
  window.addEventListener("scroll", () => { if (!railRaf && isWatch()) railRaf = requestAnimationFrame(() => { railRaf = 0; placeRail(); placeWrz(); }); }, { passive: true, capture: true });


  // U (fullscreen cinema only): fill / ratio cycle. On window capture so it runs before YouTube's own key handlers.
  // U is unused by YouTube (K J L M F C B O W I T, Shift+N/P, V suggestions wall) and by YouWatch.
  window.addEventListener("keydown", (e) => {
    if ((e.key !== "u" && e.key !== "U") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!isWatch() || !document.fullscreenElement || !document.documentElement.classList.contains("yw-cinema")) return;
    const t = (e.composedPath && e.composedPath()[0]) || e.target, tag = (t.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || t.isContentEditable) return;
    e.stopImmediatePropagation(); e.preventDefault(); cycleFit();
  }, true);
  // R toggles cinema (C is captions in YouTube), Esc leaves it (ignored while typing).
  document.addEventListener("keydown", (e) => {
    if (!isWatch() || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = (e.composedPath && e.composedPath()[0]) || e.target; // e.target is the shadow host for our panels
    const tag = (t.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || t.isContentEditable) return;
    if (e.key === "r" || e.key === "R") { e.stopPropagation(); toggleCinema(); }
    // YouTube's theater key: leave the calm layout alone and open Cinema instead.
    if ((e.key === "t" || e.key === "T") && !e.shiftKey && document.documentElement.classList.contains("yw-calm")) { e.stopPropagation(); e.preventDefault(); toggleCinema(); }
    if ((e.key === "x" || e.key === "X") && document.documentElement.classList.contains("yw-cinema")) { e.stopPropagation(); e.preventDefault(); toggleLock(); }
    if ((e.key === "i" || e.key === "I") && !document.documentElement.classList.contains("yw-cinema")) { e.stopPropagation(); e.preventDefault(); setInfo(!infoOpen); }
    if (e.key === "Escape" && infoOpen) setInfo(false);
    if (e.key === "Escape" && cmtOpen) setComments(false);
    if (e.key === "n" || e.key === "N") { e.stopPropagation(); e.preventDefault(); setNotes(!notesOpen); }
    if (e.key === "Escape" && document.documentElement.classList.contains("yw-cinema")) toggleCinema(false);
    if ((e.key === "[" || e.key === "]") && document.documentElement.classList.contains("yw-cinema")) { e.stopPropagation(); e.preventDefault(); setCine(cineNow() + (e.key === "]" ? 0.05 : -0.05)); }
  }, true);

  // Fullscreen shows only the video: hide every YouWatch layer while it's on.
  // Auto-pause when the tab is hidden (not in picture-in-picture); optionally resume on return, only if we paused it.
  let autoPaused = false;
  document.addEventListener("visibilitychange", async () => {
    if (!isWatch()) return;
    const look = (await store.get("settings")).look || {};
    const v = video(); if (!v) return;
    if (document.hidden) {
      if (look.autoPause !== false && !v.paused && !document.pictureInPictureElement) { v.pause(); autoPaused = true; }
    } else {
      if (autoPaused && look.autoResume) v.play().catch(() => {});
      autoPaused = false;
    }
  });

  // F behaviour (Settings > Fullscreen): "native" is YouTube's edge-to-edge picture, untouched by cinema or
  // the room; "room" keeps the framed video on the backdrop. Whatever cinema state you had comes back on exit.
  let fsCine = null;
  document.addEventListener("fullscreenchange", async () => {
    const html = document.documentElement, on = !!document.fullscreenElement;
    html.classList.toggle("yw-fs", on);
    if (on) {
      const st = await store.get("settings");
      fsCine = html.classList.contains("yw-cinema");
      // Cinema on when F is pressed: keep the rounded frame and room. "Edge to edge" applies from the normal page.
      const room = fsCine || ((st.look.fsMode || "native") === "room" && st.look.backdrop !== "plain");
      html.classList.toggle("yw-fs-native", !room);
      if (room && !fsCine) toggleCinema(true);
      if (!room && fsCine) { html.classList.remove("yw-cinema", "yw-locked", "yw-idle"); renderCinemaBar(); }
    } else {
      html.classList.remove("yw-fs-native");
      cycleFit(true);
      if (fsCine !== null && fsCine !== html.classList.contains("yw-cinema")) toggleCinema(fsCine);
      fsCine = null;
    }
    // Only the fullscreen element's subtree is painted, so the cinema chrome (corner handles, move bar, rail) follows it in.
    const host = H.over && H.over.host, want = on && html.classList.contains("yw-cinema") ? document.fullscreenElement : document.documentElement;
    if (host && want && host.parentNode !== want) want.appendChild(host);
    if (html.classList.contains("yw-cinema")) { syncAspect(); renderCinemaBar(); wake(); }
    window.dispatchEvent(new Event("resize"));
  });

  // ---------- autoplay, tracking, limits ----------
  function autoplayOff() {
    const b = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
    if (b) b.click();
  }

  async function track() {
    const v = video();
    if (!v || v.paused || v.ended || v.readyState < 3) return;
    const s = await store.get("session");
    const moodKey = (YW.sessionActive(s) && s.mood) || (await store.get("lastMood"));
    const k = moodKey === "learn" ? "learn" : "other";
    await store.update("usage", (u) => { const d = YW.today(); u[d] = u[d] || { learn: 0, other: 0 }; u[d][k] += 5; });
    if (s && YW.today(new Date(s.startedAt)) === YW.today()) await store.update("session", (x) => { x.watchedSec = (x.watchedSec || 0) + 5; });
    if (v.duration && v.currentTime / v.duration > 0.9) {
      const id = vid();
      await store.update("paths", (ps) => { ps.forEach((p) => { if (p.videos.some((x) => x.id === id) && !p.done.includes(id)) p.done.push(id); }); });
    }
    await checkLimits();
    renderAll();
  }

  async function checkLimits() {
    if (stopped) return;
    const s = await store.get("session");
    const b = await ui.budget();
    const sessionOver = s && s.minutes && (s.watchedSec || 0) >= (s.minutes + (s.extraMin || 0)) * 60;
    const budgetOver = b.used >= b.budget;
    if (!sessionOver && !budgetOver) return;
    stopped = true;
    video()?.pause();
    const mood = YW.MOODS.find((m) => m.key === (s && s.mood));
    const v = document.createElement("div");
    v.className = "veil wrap";
    v.innerHTML = `<div class="sheet">
      <div><span class="kicker">${budgetOver ? "Daily budget" : "Session complete"}</span>
      <h1>Done for now.</h1><p>${budgetOver ? `${b.budget} min today` : `${s.minutes + (s.extraMin || 0)} min${mood ? "  ·  " + esc(mood.label) : ""}`}</p></div>
      <div class="stat"><div><b>${Math.round(((s && s.watchedSec) || 0) / 60)} min</b><span>This session</span></div><div><b>${b.used} min</b><span>Today</span></div></div>
      <div class="foot"><button class="btn-text" data-act="more">5 more minutes</button><button class="btn-white" data-act="home">Back to home</button></div>
    </div>`;
    H.over.el.appendChild(v);
  }

  // YouTube's theater mode stretches the player edge to edge and hides the side column.
  // YouWatch has its own cinema mode (R), so the page goes back to the default layout.
  let theaterChecks = 0;
  function leaveTheater() {
    const flexy = document.querySelector("ytd-watch-flexy");
    if (!flexy || !flexy.hasAttribute("theater") || document.documentElement.classList.contains("yw-cinema")) return;
    document.querySelector(".ytp-size-button")?.click();
  }

  // ---------- lifecycle ----------
  function enter() {
    const html = document.documentElement;
    if (!isWatch()) { leave(); return; }
    html.classList.add("yw-calm");
    ensureHosts();
    if (vid() !== lastId) {
      lastId = vid(); stopped = false; noteT = null; renderKey = ""; panelKey = "";
      H.over.root.querySelector(".veil")?.remove();
      store.get("settings").then((st) => { if (st.look && st.look.cinema) toggleCinema(true); else showPill(); });
      [0, 1500, 4000].forEach((d) => setTimeout(autoplayOff, d));
      theaterChecks = 12;
    }
    renderAll(true); dock();
    if (!loop) loop = setInterval(() => {
      if (!chrome.runtime?.id) { clearInterval(loop); loop = null; return; } // extension reloaded: this tab's copy is orphaned
      if (!isWatch()) return;
      ensureHosts();
      if (theaterChecks > 0) { theaterChecks--; leaveTheater(); }
      tickUI(); dockIfMoved(); syncRate();
      tickN++;
      if (tickN % 5 === 0) { track(); renderCinemaBar(); }
      else if (tickN % 2 === 0) renderAll();
    }, 1000);
    checkLimits();
  }
  function leave() {
    savePad();
    document.documentElement.classList.remove("yw-calm", "yw-cinema", "yw-dock", "yw-notes", "yw-cmt"); cmtOpen = false;
    ["side", "over"].forEach((k) => H[k] && (H[k].host.style.display = "none"));
    clearInterval(loop); loop = null;
  }

  chrome.storage.onChanged.addListener((ch) => {
    if (ch.settings) cmtSetting(!!(ch.settings.newValue && ch.settings.newValue.look && ch.settings.newValue.look.comments));
    if (isWatch() && H.side && (ch.usage || ch.settings)) renderSidebar();
  });
  // Cinema ambience: while the video plays, sample a 6x4 copy of the frame every 1.5s and hand the
  // average colour to CSS. Nothing runs per frame and nothing runs when paused or outside cinema.
  (function ambience() {
    const html = document.documentElement, cv = document.createElement("canvas"); cv.width = 6; cv.height = 4;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    let last = "", offT = 0;
    // Seeking, buffering or a short pause keeps the room as it is; it only relaxes after 2.5 s of real pause.
    const sync = () => {
      const v = video(), cine = html.classList.contains("yw-cinema");
      const want = !!(v && cine && !v.paused && !v.ended);
      if (want || !cine) { clearTimeout(offT); offT = 0; html.classList.toggle("yw-playing", want); return; }
      if (html.classList.contains("yw-playing") && !offT) offT = setTimeout(() => { offT = 0; const w = video(); if (!w || w.paused || w.ended || !html.classList.contains("yw-cinema")) html.classList.remove("yw-playing"); }, 2500);
    };
    ["play", "playing", "pause", "ended"].forEach((t) => document.addEventListener(t, (e) => { if (e.target && e.target.tagName === "VIDEO") sync(); }, true));
    setInterval(() => {
      const v = video();
      sync();
      if (!v || v.paused || v.readyState <= 2 || !html.classList.contains("yw-cinema") || document.hidden) return;
      try {
        cx.drawImage(v, 0, 0, 6, 4);
        const d = cx.getImageData(0, 0, 6, 4).data; let r = 0, g = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
        const n = d.length / 4, mx = Math.max(r, g, b) / n || 1, k = Math.min(1.6, 200 / mx); // lift dark frames a little
        const c = [r, g, b].map((x) => Math.round(Math.min(255, (x / n) * k))).join(" ");
        if (c !== last) { last = c; html.style.setProperty("--yw-amb", c); }
      } catch (e) {}
    }, 1500);
  })();

  YW.watch = { setComments: (o) => setComments(o === undefined ? !cmtOpen : o), nudgeCine: (d) => { if (document.documentElement.classList.contains("yw-cinema")) setCine(cineNow() + d); }, toggleCinema, setNotes: (o) => setNotes(o === undefined ? !notesOpen : o), setInfo: (o) => setInfo(o === undefined ? !infoOpen : o), toggleLock,
    speedMenu: () => { const c = document.documentElement.classList.contains("yw-cinema"); const b = (c && H.over?.root.getElementById("cc-spd")) || H.over?.root.getElementById("rl-spd"); if (b) speedMenu(b); },
    qualityMenu: () => { const c = document.documentElement.classList.contains("yw-cinema"); const b = (c && H.over?.root.getElementById("cc-qlt")) || H.over?.root.getElementById("rl-qlt"); if (b) qualityMenu(b); } };
  // The Settings > Player "Comments" row is in content/settings-player.js (this file loads on watch pages only).
  document.addEventListener("yt-navigate-finish", enter);
  document.addEventListener("yt-navigate-finish", () => { fit.i = 0; document.documentElement.classList.remove("yw-fitcover"); document.documentElement.style.removeProperty("--yw-fz"); matte.src = ""; matte.locked = false; document.documentElement.classList.remove("yw-matte"); document.documentElement.style.removeProperty("--yw-ar"); });
  enter();
})();
