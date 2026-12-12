"""Prevalence check: contact sheets of random clips (8 frames evenly spread over each clip, 4 x 2),
for a reviewer to scan for the six categories. Local, needs Pillow.

    python d3_sheets.py <folder with frames named handle__videoid__i_t.jpg> <output folder>
"""
import sys
from collections import defaultdict
from pathlib import Path

from PIL import Image, ImageDraw

src, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
by = defaultdict(list)
for f in sorted(src.glob("*.jpg")):
    h, v, rest = f.stem.split("__")
    i, t = rest.split("_")
    by[(h, v)].append((int(i), float(t), f))
W, H = 360, 640
n = 0
index = []
for (h, v), fs in sorted(by.items()):
    fs.sort()
    sheet = Image.new("RGB", (W * 4, H * 2), "black")
    d = ImageDraw.Draw(sheet)
    for i, t, f in fs[:8]:
        im = Image.open(f).convert("RGB")
        im.thumbnail((W, H))
        x, y = (i % 4) * W, (i // 4) * H
        sheet.paste(im, (x + (W - im.width) // 2, y + (H - im.height) // 2))
        d.rectangle([x, y, x + 34, y + 26], fill="yellow")
        d.text((x + 6, y + 6), str(i + 1), fill="black")
    n += 1
    name = f"s{n:03d}.jpg"
    sheet.save(out / name, quality=85)
    index.append(f"{name}\t{h}\t{v}\t" + ",".join(f"{t:.1f}" for _, t, _ in fs[:8]))
(out / "index.tsv").write_text("\n".join(index) + "\n", encoding="utf-8")
print(n, "sheets")
