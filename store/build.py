#!/usr/bin/env python3
"""Builds YouWatch from one source folder.

  python3 store/build.py            -> dist/full, dist/store and a zip of each
  python3 store/build.py --out DIR  -> same, into DIR

full  = the source folder as it is (the personal and website build).
store = the Chrome Web Store build: the features named in store/profile.json "cut" are left out.

How a cut works:
  1. Lines from one containing "@cut:<name> start" to one containing "@cut:<name> end" are removed.
  2. Files listed in FILES[<name>] are dropped from the folder and the manifest.
  3. content/build.js is rewritten so code can check YW_BUILD.cut.<name> at run time.
To cut one more feature after a review, add its name to "cut" in profile.json and run this again.
"""
import json, os, re, shutil, subprocess, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, "youwatch")
SKIP = {".DS_Store", "Thumbs.db"}
# Developer notes in the extension folder: not part of the extension, and they describe the cut markers. Store build only.
STORE_SKIP = {"README.md"}
FILES = {
    "frameNotes": ["content/sketch.js", "content/vendor/freehand.js"],
    "askYouTube": ["content/askchats.js"],
    "updateCheck": ["update-bg.js", "content/update.js"],
}
# Text that must not be in the store build once its feature is cut.
MUST_NOT = {
    "ytWordmark": ['class="prem"', '<span class="logo">${icon("play"', '<span class="logo">${YW.icon("play"'],
    "transcriptExport": ["Download as Markdown", "text/markdown"],
    "frameNotes": ['toDataURL("image/jpeg"', '["Draw", "B"]', 'class="m-pen"'],
    "adHiding": ["ytd-ad-slot-renderer"],
    "paidPromoHide": ["ytp-paid-content-overlay"],
    "updateCheck": ["update-bg.js", "api.github.com"],
    "githubReport": ["report.bug", "report.feature", "github.com/Brand-Bakery", "issues/new"],
}
# Same, for text that is fine elsewhere but not in one file once its feature is cut.
MUST_NOT_IN = {
    "ytWordmark": {"content/watch.js": ["#FF0033"]},  # the red YouTube play box in the cinema nav
}
IMPORT = re.compile(r"importScripts\(([^)]*)\)")
MARK = re.compile(r"@cut:(\w+)\s+(start|end)")


def strip(text, cut, path):
    out, skipping = [], None
    for line in text.split("\n"):
        m = MARK.search(line)
        if m:
            name, edge = m.group(1), m.group(2)
            if edge == "start":
                if skipping: sys.exit(f"{path}: @cut:{name} starts inside @cut:{skipping}")
                if name in cut: skipping = name
            else:
                if skipping and skipping != name: sys.exit(f"{path}: @cut:{name} ends inside @cut:{skipping}")
                skipping = None
            continue  # marker lines never ship in the store build
        if not skipping: out.append(line)
    if skipping: sys.exit(f"{path}: @cut:{skipping} never ends")
    return "\n".join(out)


def walk(base):
    for d, _, names in os.walk(base):
        for n in sorted(names):
            if n in SKIP: continue
            full = os.path.join(d, n)
            yield os.path.relpath(full, base).replace(os.sep, "/"), full


def build(target, out, profile):
    cut = set(profile["cut"]) if target == "store" else set()
    unknown = cut - set(profile.get("available", {}))
    if unknown: sys.exit(f"profile.json: unknown cut name(s) {sorted(unknown)}")
    dropped = {f for name in cut for f in FILES.get(name, [])}
    dest = os.path.join(out, target)
    shutil.rmtree(dest, ignore_errors=True)
    written = set()
    for rel, full in walk(SRC):
        if rel in dropped or (target == "store" and rel in STORE_SKIP): continue
        to = os.path.join(dest, rel)
        os.makedirs(os.path.dirname(to), exist_ok=True)
        if target == "store" and rel.endswith((".js", ".css", ".html")):
            text = strip(open(full, encoding="utf-8").read(), cut, rel)
            if rel == "content/build.js":
                text = ("// Which build this is. cut: features this build leaves out.\n"
                        f"globalThis.YW_BUILD = {json.dumps({'target': 'store', 'cut': {k: True for k in sorted(cut)}})};\n")
            open(to, "w", encoding="utf-8").write(text)
        elif target == "store" and rel == "manifest.json":
            m = json.load(open(full, encoding="utf-8"))
            if profile.get("name"): m["name"] = profile["name"]
            if profile.get("description"): m["description"] = profile["description"]
            for cs in m.get("content_scripts", []):
                cs["js"] = [f for f in cs.get("js", []) if f not in dropped]
                if "css" in cs: cs["css"] = [f for f in cs["css"] if f not in dropped]
            # An entry left with no scripts and no styles is invalid in a manifest: drop it.
            m["content_scripts"] = [cs for cs in m.get("content_scripts", []) if cs.get("js") or cs.get("css")]
            json.dump(m, open(to, "w", encoding="utf-8"), indent=2); open(to, "a").write("\n")
        else:
            shutil.copyfile(full, to)
        written.add(rel)
    # The full build is shared with others, so the PolyForm licence and its Required Notice travel with every copy.
    if target == "full":
        shutil.copyfile(os.path.join(ROOT, "LICENSE"), os.path.join(dest, "LICENSE"))
        written.add("LICENSE")
    # A folder that could not be cleared may hold files from an older build.
    stale = [rel for rel, _ in walk(dest) if rel not in written]
    for rel in stale:
        try: os.remove(os.path.join(dest, rel))
        except OSError: sys.exit(f"{target}: old file {rel} is still in {dest}. Delete that folder and run again.")
    check(target, dest, cut)
    version = json.load(open(os.path.join(dest, "manifest.json")))["version"]
    zpath = os.path.join(out, f"youwatch-{target}-{version}.zip")
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for rel, full in walk(dest): z.write(full, rel)
    print(f"{target}: {len(written)} files, cut={sorted(cut) or 'nothing'} -> {zpath} ({os.path.getsize(zpath) // 1024} KB)")


def check(target, dest, cut):
    m = json.load(open(os.path.join(dest, "manifest.json")))
    refs = [m["background"]["service_worker"]] + list(m.get("icons", {}).values())
    for cs in m.get("content_scripts", []): refs += cs.get("js", []) + cs.get("css", [])
    missing = [r for r in refs if not os.path.exists(os.path.join(dest, r))]
    if missing: sys.exit(f"{target}: manifest names missing files {missing}")
    empty = [i for i, cs in enumerate(m.get("content_scripts", [])) if not cs.get("js") and not cs.get("css")]
    if empty: sys.exit(f"{target}: content_scripts entries {empty} have neither js nor css")
    # Every importScripts() file in the service worker must ship too, or the worker fails to start.
    sw = os.path.join(dest, m["background"]["service_worker"])
    imported = [f for args in IMPORT.findall(open(sw, encoding="utf-8").read()) for f in re.findall(r"[\"']([^\"']+)[\"']", args)]
    gone = [f for f in imported if not os.path.exists(os.path.join(os.path.dirname(sw), f))]
    if gone: sys.exit(f"{target}: {m['background']['service_worker']} imports missing files {gone}")
    # Chrome orders content script groups by id as text, so group 10 runs before group 2. Keep it to 10 or fewer.
    if len(m.get("content_scripts", [])) > 10: sys.exit(f"{target}: manifest has more than 10 content_scripts entries")
    first = m["content_scripts"][0]["js"][0] if m.get("content_scripts") else ""
    if first != "content/build.js": sys.exit(f"{target}: content/build.js must be the first content script, found {first}")
    node = shutil.which("node")
    for rel, full in walk(dest):
        if not rel.endswith((".js", ".css", ".html")): continue
        text = open(full, encoding="utf-8").read()
        if target == "store":
            if "@cut:" in text: sys.exit(f"store: marker left in {rel}")
            for name in cut:
                for bad in MUST_NOT.get(name, []):
                    if bad in text: sys.exit(f"store: {rel} still has {bad!r} (cut {name})")
                for bad in MUST_NOT_IN.get(name, {}).get(rel, []):
                    if bad in text: sys.exit(f"store: {rel} still has {bad!r} (cut {name})")
        if node and rel.endswith(".js"):
            r = subprocess.run([node, "--check", full], capture_output=True, text=True)
            if r.returncode: sys.exit(f"{target}: syntax error in {rel}\n{r.stderr}")
    if not node: print(f"{target}: node not found, JavaScript syntax was not checked")


if __name__ == "__main__":
    if any(x in sys.argv for x in ("-h", "--help")): print(__doc__); sys.exit(0)
    out = os.path.join(ROOT, "dist")
    if "--out" in sys.argv: out = os.path.abspath(sys.argv[sys.argv.index("--out") + 1])
    profile = json.load(open(os.path.join(HERE, "profile.json"), encoding="utf-8"))
    os.makedirs(out, exist_ok=True)
    for target in ("full", "store"): build(target, out, profile)
