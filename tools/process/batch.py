#!/usr/bin/env python3
"""Agent client for the per-clip dossier extraction: fetch a batch of clips, submit results.

    python tools/process/batch.py fetch <agent> --model <model> [-n 20]
    python tools/process/batch.py submit "<batch folder>"
    python tools/process/batch.py status
    python tools/process/batch.py finalize
    python tools/process/batch.py prompt <agent> --model <model> [-n 20]

`fetch` claims clips on the compute box (process_queue.py) and writes, in
<out>/<batch>/ (default C:\\Users\\<you>\\brandfit-dl\\process\\):

    clips.txt      the clips, in the layout of the prompt's input template, lines wrapped;
                   this is what the agent reads
    results.json   a template with every clip id; the agent fills it in
    batch.json     the same batch as data (agent, model, sources), for scripts and for `submit`

`submit` takes only the folder: agent and batch come from batch.json. It prints the queue's
answer. Exit code 0 = accepted, 3 = returned once for correction, 1 = refused.

`prompt` prints PROMPT.md followed by the literal fetch command of one agent, ready to be
handed to that agent, so that no agent has to fill in its own name.

Needs the ssh key ~/.ssh/brandfit.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import textwrap
from pathlib import Path

HOST = "root@195.201.29.65"
KEY = Path.home() / ".ssh" / "brandfit"
SSH = ["ssh", "-i", str(KEY), "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes",
       "-o", "ConnectTimeout=20", HOST]
QUEUE = "python3 /srv/brandfit/repo-tools/process/process_queue.py"
OUT = Path.home() / "brandfit-dl" / "process"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$")
MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,59}$")
WIDTH = 150          # the agent's file reader cuts very long lines, so every text is wrapped


def ssh(command: str, stdin: bytes | None = None, timeout: int = 600) -> subprocess.CompletedProcess:
    return subprocess.run(SSH + [command], input=stdin, capture_output=True, timeout=timeout)


def fail(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(1)


def wrap(text: str, indent: str = "  ") -> list[str]:
    out = []
    for para in str(text).splitlines():
        out += textwrap.wrap(para, WIDTH, initial_indent=indent, subsequent_indent=indent,
                             break_long_words=False, break_on_hyphens=False) or []
    return out or [indent + "(gol)"]


def render(batch: dict) -> str:
    """The batch as text, one block per clip. Section names are the values of `quote_source`."""
    clips = batch["clips"]
    L = [f"BATCH {batch['batch']} · {len(clips)} clipuri · agent {batch['agent']} · model {batch['model']}",
         "", "Numele secțiunilor de mai jos (transcript, descriere, text_pe_clip, comentarii, sunet, detectii,",
         "eticheta_reclama) sunt valorile permise pentru `quote_source`. Un citat se copiază exact dintr-o secțiune.",
         "Rândurile lungi sunt rupte doar ca să poată fi citite: un citat poate trece peste sfârșitul de rând.", ""]
    if batch.get("known_brands"):
        L += ["BRANDURI DEJA ÎNTÂLNITE ÎN ALTE CLIPURI (doar ca să scrii numele la fel; nu raporta un brand pentru că e aici):"]
        L += wrap(", ".join(batch["known_brands"])) + [""]
    for k, c in enumerate(clips, 1):
        m = c["metrics"]
        L += ["=" * 100, f"CLIP {k}/{len(clips)}", f"id: {c['video_id']}",
              f"creator: @{c['handle']} ({c.get('display_name') or '?'})",
              f"data: {(c.get('posted_at') or '?')[:10]}   durată: {c.get('duration')} s",
              f"cifre: {m.get('views')} vizualizări, {m.get('likes')} like-uri, {m.get('comments')} comentarii, "
              f"{m.get('shares')} distribuiri, {m.get('saves')} salvări",
              f"hashtag-uri: {' '.join('#' + h for h in c['hashtags']) or '(niciunul)'}",
              f"mențiuni (conturi taguite): {', '.join(c['mentions']) or '(niciuna)'}", ""]
        L += ["descriere:"] + (wrap(c["caption"]) if c["caption"] else ["  (fără descriere)"]) + [""]
        L.append("text_pe_clip:")
        for s in c["sticker_texts"]:
            w = wrap(" ".join(s.split()), "    ")
            L += ["  - " + w[0].strip()] + w[1:]
        if not c["sticker_texts"]:
            L.append("  (niciunul)")
        snd = c["sound"]
        L += ["", "sunet:" + ("" if snd["text"] else " (necunoscut)")]
        if snd["text"]:
            L += wrap(snd["text"])
            L.append("  [sunet original: o înregistrare a unui utilizator, nu o piesă publicată]" if snd["original"]
                     else "  [piesă sau sunet preluat]")
        ad = c.get("tiktok_ad_label")
        L += ["", "eticheta_reclama:", "  Clip marcat pe TikTok ca reclamă (etichetă de conținut comercial)" if ad
              else "  (fără etichetă)" if ad is False else "  (necunoscut)"]
        tr = c["transcript"]
        L += ["", f"transcript (limba detectată: {tr.get('language') or 'niciuna'}):"]
        L += wrap(tr["text"]) if tr["text"] else ["  (fără vorbire)"]
        L += ["", "detectii (detecții vizuale confirmate):"]
        for d in c["detections"]:
            w = wrap(f"{d['category']}: {d['label'] or ''}. {d['description'] or ''}", "    ")
            L += ["  - " + w[0].strip()] + w[1:]
        if not c["detections"]:
            L.append("  (niciuna)")
        L += ["", f"comentarii ({len(c['top_comments'])}):"]
        for j, cm in enumerate(c["top_comments"], 1):
            w = wrap(" ".join(cm["text"].split()), "      ")
            L += [f"  {j:>2}. [{cm['likes']} like-uri] " + w[0].strip()] + w[1:]
        if not c["top_comments"]:
            L.append("  (niciunul)")
        known = {cid: names for cid, names in (c.get("known_items") or {}).items() if names}
        if known:
            L += ["", "deja în fișa acestui creator (doar ca să scrii `item` la fel; nu raporta nimic pentru că e aici):"]
            for cid, names in known.items():
                L += wrap(f"{cid}: " + "; ".join(names))
        L.append("")
    return "\n".join(L) + "\n"


def cmd_fetch(a) -> None:
    if not NAME_RE.match(a.agent):
        fail("agent name: letters, digits, . _ - only")
    if not MODEL_RE.match(a.model):
        fail("--model: a plain model name, for example claude-haiku-5-5")
    cmd = f"{QUEUE} claim {a.agent} {int(a.n)} --model {a.model}"
    if a.handle:
        if not re.match(r"^[A-Za-z0-9_.,-]+$", a.handle):
            fail("--handle: creator handles separated by commas")
        cmd += f" --handle {a.handle}"
    if a.which != "auto":
        cmd += f" --pass {a.which}"
    if a.ids:
        if not re.match(r"^[0-9,]+$", a.ids):
            fail("--ids: clip ids separated by commas")
        cmd += f" --ids {a.ids}"
    r = ssh(cmd)
    if r.returncode != 0:
        fail("claim failed: " + r.stderr.decode("utf-8", "replace").strip())
    batch = json.loads(r.stdout.decode("utf-8"))
    if not batch["clips"]:
        print("NOTHING TO PROCESS: no free clips right now. Stop here; do not submit anything.")
        if batch.get("note"):
            print(batch["note"])
        return
    folder = Path(a.out) / batch["batch"]
    folder.mkdir(parents=True, exist_ok=True)
    batch["folder"] = str(folder)
    (folder / "batch.json").write_text(json.dumps(batch, ensure_ascii=False, indent=1), encoding="utf-8")
    text = render(batch)
    (folder / "clips.txt").write_text(text, encoding="utf-8")
    template = {"batch": batch["batch"], "clips": [
        {"video_id": c["video_id"], "about": None, "format": None, "updates": None, "people": None, "themes": None}
        for c in batch["clips"]]}
    (folder / "results.json").write_text(json.dumps(template, ensure_ascii=False, indent=1), encoding="utf-8")
    lines = text.count("\n")
    print(f"BATCH {batch['batch']}: {len(batch['clips'])} clips, claimed for {batch['stale_after_minutes']} minutes")
    print(f"read:    {folder / 'clips.txt'}   ({lines} lines, {len(text)} characters)")
    print(f"fill in: {folder / 'results.json'}")
    print("then run exactly:")
    print(f'python tools/process/batch.py submit "{folder}"')


def cmd_submit(a) -> None:
    folder = Path(a.folder)
    try:
        batch = json.loads((folder / "batch.json").read_text("utf-8"))
        raw = (folder / "results.json").read_bytes().decode("utf-8-sig")
    except (OSError, ValueError) as e:
        fail(f"REFUSED: cannot read batch.json and results.json in {folder}: {e}. Pass the batch folder that "
             "`fetch` printed. Nothing was sent.")
    try:
        data = json.loads(raw)
    except ValueError as e:
        fail(f"REFUSED: results.json is not valid JSON: {e}. Nothing was sent.")
    if not isinstance(data, dict) or data.get("batch") != batch["batch"]:
        fail(f"REFUSED: results.json must keep \"batch\": \"{batch['batch']}\". Nothing was sent.")
    r = ssh(f"{QUEUE} submit {batch['agent']}", stdin=raw.encode("utf-8"))
    out = (r.stdout.decode("utf-8", "replace") + r.stderr.decode("utf-8", "replace")).strip()
    print(out)
    sys.exit({0: 0, 3: 3}.get(r.returncode, 1))


def cmd_remote(a) -> None:
    r = ssh(f"{QUEUE} {a.cmd}")
    print((r.stdout.decode("utf-8", "replace") + r.stderr.decode("utf-8", "replace")).strip())
    sys.exit(0 if r.returncode == 0 else 1)


def cmd_prompt(a) -> None:
    if not NAME_RE.match(a.agent) or not MODEL_RE.match(a.model):
        fail("agent and model: letters, digits, . _ - only")
    text = Path(__file__).with_name("PROMPT.md").read_text("utf-8").split("\n---\n", 1)[1]
    print(text.strip())
    print("\n## Your fetch command\n\nRun exactly this line, from `E:\\hackstage\\brand-fit`, without changing anything in it:\n")
    print(f"```\npython tools/process/batch.py fetch {a.agent} --model {a.model} -n {int(a.n)}\n```")


def main() -> None:
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="claim a batch of clips")
    f.add_argument("agent")
    f.add_argument("--model", required=True, help="the model the agent runs on, recorded in every output file")
    f.add_argument("-n", type=int, default=20)
    f.add_argument("--handle", default="", help="only these creators, comma separated")
    f.add_argument("--ids", default="", help="only these clip ids, comma separated")
    f.add_argument("--pass", dest="which", choices=("auto", "1", "2"), default="auto",
                   help="auto (default): pass 1, the newest 150 clips per account; pass 2 only when pass 1 is done")
    f.add_argument("--out", default=str(OUT))
    f.set_defaults(fn=cmd_fetch)
    s = sub.add_parser("submit", help="send results.json of a batch folder")
    s.add_argument("folder")
    s.set_defaults(fn=cmd_submit)
    for name in ("status", "finalize"):
        sub.add_parser(name, help=f"run `{name}` on the compute box").set_defaults(fn=cmd_remote)
    p = sub.add_parser("prompt", help="print the agent prompt with the literal fetch command")
    p.add_argument("agent")
    p.add_argument("--model", required=True)
    p.add_argument("-n", type=int, default=20)
    p.set_defaults(fn=cmd_prompt)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
