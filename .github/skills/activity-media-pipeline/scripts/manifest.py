#!/usr/bin/env python3
"""Read/write activity scripts (the source text for TTS, captions and details JSON).

One file per language, all in the same format: docs/routines_manifest.json (English, the original)
and docs/routines_manifest.{lang}.json (translations).

`status` reports what has been made per activity and language (archive + optionally Storage).
"""
import argparse, datetime, glob, json, os, re, subprocess, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), *[".."] * 4))
ASSETS = os.path.expanduser(os.environ.get("KIDOCOACH_ASSETS", "~/workspace/kidocoach-assets"))
BUCKET = "gs://kids-routine-coach-app.firebasestorage.app/avatars/becky"
# Sample name baked into each language's Part 1 render (the app replaces that audio per child).
SAMPLES = {"en": "Jonathan", "es": "Mateo", "he": "יונתן"}
LANGS = list(SAMPLES)


def path(lang):
    return os.path.join(ROOT, "docs", "routines_manifest.json" if lang == "en" else f"routines_manifest.{lang}.json")
TONE = {"Encouraging": "encouraging", "Cheerful": "cheerful", "Relaxing": "calm"}


def load(lang):
    if not os.path.exists(path(lang)):
        return []
    with open(path(lang), encoding="utf-8") as f:
        return json.load(f)


def save(lang, data):
    with open(path(lang), "w", encoding="utf-8") as f:
        f.write(json.dumps(data, indent=2, ensure_ascii=False))


def clean(text):
    return re.sub(r"\s+", " ", text).strip()


def cmd_add(a):
    if not re.fullmatch(r"[a-z0-9_]+", a.id):
        sys.exit(f"invalid key '{a.id}': use [a-z0-9_]+")
    if a.prompt not in TONE:
        sys.exit(f"--prompt must be one of {', '.join(TONE)}")
    sample = SAMPLES[a.lang]
    p1, p2 = clean(a.p1).replace("{name}", sample), clean(a.p2)
    if sample not in p1:
        sys.exit(f"--p1 must contain {{name}} or the {a.lang} sample name {sample}")
    if sample in p2 or "{name}" in p2:
        sys.exit("--p2 must not contain the child's name")
    data, opt = load(a.lang), f"opt_{a.option}"
    prompt = a.prompt
    if a.lang != "en":  # a translation follows the English script: same key, option and tone
        source = next((e for e in load("en") if e["id"] == a.id), None)
        if not source or opt not in source:
            sys.exit(f"add the English script of {a.id}.{opt} first; translations follow it")
        prompt = source[opt]["p1"]["prompt"]
    entry = next((e for e in data if e["id"] == a.id), None)
    if entry is None:
        entry = {"id": a.id, "title": a.title or a.id.replace("_", " ").title()}
        data.append(entry)
    elif opt in entry and not a.replace:
        sys.exit(f"{a.id}.{opt} ({a.lang}) already exists; pass --replace or use another --option")
    if a.title:
        entry["title"] = a.title
    entry[opt] = {"p1": {"prompt": prompt, "text": p1}, "p2": {"prompt": prompt, "text": p2}}
    save(a.lang, data)
    print(f"{a.id}.{opt} saved → {os.path.relpath(path(a.lang), ROOT)}")
    cmd_show(argparse.Namespace(id=a.id, option=a.option, lang=a.lang))


def get(key, option, lang):
    entry = next((e for e in load(lang) if e["id"] == key), None)
    if not entry or f"opt_{option}" not in entry:
        sys.exit(f"{key}.opt_{option} not in {path(lang)}")
    return entry, entry[f"opt_{option}"]


def cmd_show(a):
    entry, o = get(a.id, a.option, a.lang)
    print(json.dumps({
        "id": entry["id"], "title": entry["title"], "option": a.option, "lang": a.lang,
        "sample_name": SAMPLES[a.lang],
        "part1_tts_text": o["p1"]["text"],
        "part2_tts_text": o["p2"]["text"],
        "catalog_part1": {"text": o["p1"]["text"].replace(SAMPLES[a.lang], "{name}"), "tone": TONE[o["p1"]["prompt"]]},
        "prompt": o["p2"]["prompt"],
    }, indent=2, ensure_ascii=False))


def cmd_text(a):
    _, o = get(a.id, a.option, a.lang)
    sys.stdout.write(o[a.part]["text"] + "\n")


STAGES = [  # (column, files that must all exist in routines/KEY/option_x/{lang}/)
    ("TTS", ["part1.wav", "part2.wav"]),
    ("Video", ["part1.mp4", "part2.mp4"]),
    ("Captions", ["captions.json"]),
    ("Player", ["player.html"]),
]


def archive_dir(key, lang):
    """The option folder that got furthest for this language (None if nothing was made)."""
    best, score = None, 0
    for d in sorted(glob.glob(os.path.join(ASSETS, "routines", key, "option_*", lang))):
        n = sum(all(os.path.isfile(os.path.join(d, f)) for f in files) for _, files in STAGES)
        if n > score:
            best, score = d, n
    return best


def remote_files(lang):
    prefix = BUCKET + ("/" if lang == "en" else f"/{lang}/")
    try:
        out = subprocess.run(["gcloud", "storage", "ls", prefix], capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if out.returncode != 0:
        return set() if "matched no objects" in out.stderr else None
    return {line.rsplit("/", 1)[-1] for line in out.stdout.split() if not line.endswith("/")}


def cmd_status(a):
    keys = [e["id"] for e in load("en")]
    keys += sorted({e["id"] for l in LANGS[1:] for e in load(l)} - set(keys))
    lines = [
        "# Activity media status",
        "",
        f"Generated {datetime.datetime.now():%Y-%m-%d %H:%M} by `manifest.py status`"
        + (" (archive + Storage)." if a.remote else " (archive only; add --remote for Storage)."),
        "Archive: `routines/KEY/option_x/{lang}/`. ✅ done · ❌ missing · — no script in that language.",
        "Player = `player.html` in the archive folder (open it to watch Part 1 → Part 2 with synced captions).",
        "",
    ]
    for lang in LANGS:
        scripted = {e["id"] for e in load(lang)}
        remote = remote_files(lang) if a.remote else None
        cols = ["Activity", "Script"] + [c for c, _ in STAGES] + (["Published"] if a.remote else []) + ["Folder"]
        lines += [f"## {lang}", "", "| " + " | ".join(cols) + " |", "|" + "---|" * len(cols)]
        done = 0
        for key in keys:
            if key not in scripted:
                lines.append(f"| {key} | — |" + " — |" * (len(cols) - 2))
                continue
            d = archive_dir(key, lang)
            row = [key, "✅"]
            for _, files in STAGES:
                row.append("✅" if d and all(os.path.isfile(os.path.join(d, f)) for f in files) else "❌")
            if a.remote:
                pub = remote is not None and {f"{key}_p1.mp4", f"{key}.mp4", f"{key}_captions.json"} <= remote
                row.append("✅" if pub else ("?" if remote is None else "❌"))
            done += all(c == "✅" for c in row[1:])
            row.append(f"`{os.path.relpath(d, os.path.join(ASSETS, 'routines'))}`" if d else "")
            lines.append("| " + " | ".join(row) + " |")
        lines += ["", f"{done}/{len(scripted)} complete.", ""]
    text = "\n".join(lines)
    if a.write:
        out = os.path.join(ASSETS, "routines", "STATUS.md")
        with open(out, "w", encoding="utf-8") as f:
            f.write(text)
        print(f"wrote {out}")
    else:
        print(text)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    sp = ap.add_subparsers(dest="cmd", required=True)
    ad = sp.add_parser("add", help="add/replace an activity script option")
    ad.add_argument("--id", required=True)
    ad.add_argument("--title", help="activity name in the script's language")
    ad.add_argument("--p1", required=True, help="greeting with {name} (or the language's sample name), e.g. 'Doggy time, {name}!'")
    ad.add_argument("--p2", required=True, help="Part 2 paragraph, spoken verbatim, no name")
    ad.add_argument("--prompt", default="Encouraging", help="Encouraging | Cheerful | Relaxing (translations take the English script's)")
    ad.add_argument("--option", default="a", help="script option letter (opt_a, opt_b, …)")
    ad.add_argument("--replace", action="store_true")
    sh = sp.add_parser("show", help="print the TTS texts and derived catalog part1")
    tx = sp.add_parser("text", help="print one part's exact text (pipe into part2.txt)")
    for p in (sh, tx):
        p.add_argument("--id", required=True)
        p.add_argument("--option", default="a")
    tx.add_argument("--part", choices=["p1", "p2"], default="p2")
    for p in (ad, sh, tx):
        p.add_argument("--lang", choices=LANGS, default="en", help="script language (default en)")
    st = sp.add_parser("status", help="what has been made per activity × language")
    st.add_argument("--remote", action="store_true", help="also check Firebase Storage (gcloud)")
    st.add_argument("--write", action="store_true", help="write routines/STATUS.md in the assets folder")
    a = ap.parse_args()
    {"add": cmd_add, "show": cmd_show, "text": cmd_text, "status": cmd_status}[a.cmd](a)


if __name__ == "__main__":
    main()
