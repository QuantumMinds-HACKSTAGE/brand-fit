"""Concepte de logo Brand-Fit: un influencer (cap de profil cu o cameră în colțul din stânga sus) și un brand (o
instituție), legați de două săgeți: de la influencer la brand pe sus, de la brand la influencer pe jos.

Pictogramele sunt din Lucide (lucide.dev, licență ISC, în lucide/); săgețile și fundalurile sunt desenate aici.

    python logo/generate.py        # scrie logo/concepts/*.svg și logo/index.html
"""

import math
import re
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE / "concepts"

# roz în trei tonuri, plus prune pentru contrast și o cerneală aproape neagră
PINK = "#ff3d8b"
PINK_LIGHT = "#ff8cc0"
PINK_PALE = "#ffe3ef"
MAGENTA = "#d61f69"
PLUM = "#5b1a48"
INK = "#1d1420"
CORAL = "#ff7a6b"
VIOLET = "#8b3dff"


def lucide(name: str) -> str:
    """Elementele din interiorul unei pictograme Lucide (viewBox 24 × 24)."""
    svg = (HERE / "lucide" / f"{name}.svg").read_text(encoding="utf-8")
    return re.search(r"<svg[^>]*>(.*)</svg>", svg, re.S).group(1).strip()


def icon(name: str, cx: float, cy: float, size: float, color: str, width: float = 2.0) -> str:
    """Pictograma centrată în (cx, cy), cu linia de `width` pixeli la mărimea finală (nu scalată)."""
    k = size / 24
    return (
        f'<g transform="translate({cx - size / 2:.2f} {cy - size / 2:.2f}) scale({k:.4f})" fill="none" stroke="{color}" '
        f'stroke-width="{width / k:.3f}" stroke-linecap="round" stroke-linejoin="round">{lucide(name)}</g>'
    )


def arrow(p0, c1, c2, p3, color: str, width: float, head: float) -> str:
    """O curbă Bézier cu vârf de săgeată la capăt, orientat după tangentă."""
    dx, dy = p3[0] - c2[0], p3[1] - c2[1]
    a = math.atan2(dy, dx)
    wing = lambda s: (p3[0] - head * math.cos(a + s * 0.55), p3[1] - head * math.sin(a + s * 0.55))
    w1, w2 = wing(1), wing(-1)
    return (
        f'<path d="M{p0[0]:.1f} {p0[1]:.1f} C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {p3[0]:.1f} {p3[1]:.1f}" '
        f'fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round"/>'
        f'<path d="M{w1[0]:.1f} {w1[1]:.1f} L{p3[0]:.1f} {p3[1]:.1f} L{w2[0]:.1f} {w2[1]:.1f}" fill="none" stroke="{color}" '
        f'stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"/>'
    )


def loop(a, b, r: float, lift: float, color_top: str, color_bottom: str, width: float, head: float, gap: float = 14) -> str:
    """Cele două săgeți dintre centrele a și b: a → b pe sus, b → a pe jos (un ciclu)."""
    (ax, ay), (bx, by) = a, b
    ang = math.atan2(by - ay, bx - ax)
    # punctele de plecare și sosire stau pe cercurile din jurul pictogramelor, deasupra și dedesubtul axei
    def on(c, rad, t):
        return (c[0] + rad * math.cos(t), c[1] + rad * math.sin(t))
    nx, ny = math.sin(ang), -math.cos(ang)  # normala „în sus” față de axa a–b
    top = arrow(
        on(a, r + gap, ang - 1.25),
        (ax + (bx - ax) * 0.2 + nx * lift, ay + (by - ay) * 0.2 + ny * lift),
        (ax + (bx - ax) * 0.8 + nx * lift, ay + (by - ay) * 0.8 + ny * lift),
        on(b, r + gap, ang + math.pi + 1.25),
        color_top, width, head,
    )
    bottom = arrow(
        on(b, r + gap, ang + math.pi - 1.25),
        (ax + (bx - ax) * 0.8 - nx * lift, ay + (by - ay) * 0.8 - ny * lift),
        (ax + (bx - ax) * 0.2 - nx * lift, ay + (by - ay) * 0.2 - ny * lift),
        on(a, r + gap, ang + 1.25),
        color_bottom, width, head,
    )
    return top + bottom


def influencer(cx, cy, r, disc: str | None, glyph: str, cam_bg: str, cam_glyph: str, cam_ring: str, head: str = "user-round") -> str:
    """Capul de profil, cu o cameră mică în colțul din stânga sus (creatorul de conținut)."""
    out = f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{disc}"/>' if disc else ""
    out += icon(head, cx, cy + r * 0.04, r * 1.22, glyph, r * 0.11)
    bx, by, br = cx - r * 0.74, cy - r * 0.74, r * 0.42
    out += f'<circle cx="{bx:.1f}" cy="{by:.1f}" r="{br:.1f}" fill="{cam_bg}" stroke="{cam_ring}" stroke-width="{r * 0.09:.1f}"/>'
    out += icon("camera", bx, by, br * 1.18, cam_glyph, r * 0.075)
    return out


def brand(cx, cy, r, disc: str | None, glyph: str, name: str = "landmark") -> str:
    out = f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{disc}"/>' if disc else ""
    return out + icon(name, cx, cy, r * 1.1, glyph, r * 0.11)


def svg(body: str, defs: str = "", w: int = 512, h: int = 512, title: str = "Brand-Fit") -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" role="img" aria-label="{title}">'
        f"<title>{title}</title><defs>{defs}</defs>{body}</svg>\n"
    )


def grad(id_: str, a: str, b: str, x2: str = "1", y2: str = "1") -> str:
    return f'<linearGradient id="{id_}" x1="0" y1="0" x2="{x2}" y2="{y2}"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient>'


L, R, MID, ICON_R = (132, 262), (380, 262), 256, 74


def concept_badges():
    """1. Două insigne rotunde: influencerul roz, brandul prune; săgețile în degrade roz."""
    defs = grad("pk", PINK, MAGENTA) + grad("ar1", PINK_LIGHT, PINK, "1", "0") + grad("ar2", MAGENTA, PLUM, "1", "0")
    body = loop(L, R, ICON_R, 205, "url(#ar1)", "url(#ar2)", 16, 26)
    body += influencer(*L, ICON_R, "url(#pk)", "#fff", "#fff", PINK, "#fff")
    body += brand(*R, ICON_R, PLUM, "#fff")
    return svg(body, defs, title="Brand-Fit: insigne")


def concept_app():
    """2. Pictogramă de aplicație: pătrat rotunjit în degrade roz–magenta, totul alb."""
    defs = grad("bg", "#ff5fa2", "#c2185b")
    body = '<rect x="16" y="16" width="480" height="480" rx="112" fill="url(#bg)"/>'
    body += loop(L, R, 66, 180, "#fff", "#ffd1e5", 15, 24)
    body += influencer(*L, 66, None, "#fff", "#ff3d8b", "#fff", "#fff")
    body += brand(*R, 66, None, "#fff")
    return svg(body, defs, title="Brand-Fit: aplicație")


def concept_line():
    """3. Monolinie: pictograme din linie cerneală, săgeți roz, fără umpluturi; bun și la dimensiuni mici."""
    body = loop(L, R, 70, 200, PINK, PINK, 15, 24)
    body += influencer(*L, 70, None, INK, "#fff", INK, INK)
    body += brand(*R, 70, None, INK)
    return svg(body, title="Brand-Fit: monolinie")


def concept_diagonal():
    """4. Diagonală: influencerul în colțul din stânga sus, brandul în dreapta jos, ciclul în jurul lor."""
    a, b = (160, 160), (352, 352)
    defs = grad("pk", PINK, MAGENTA) + grad("ar", PINK_LIGHT, MAGENTA)
    body = loop(a, b, 72, 170, "url(#ar)", PLUM, 15, 24)
    body += influencer(*a, 72, "url(#pk)", "#fff", "#fff", PINK, "#fff")
    body += brand(*b, 72, PINK_PALE, PLUM, "building")
    return svg(body, defs, title="Brand-Fit: diagonală")


def concept_store():
    """5. Brand de retail: magazin în coral, influencer roz; săgețile își schimbă culoarea pe drum."""
    defs = grad("pk", PINK, "#ff5fa2") + grad("co", CORAL, "#ff9a5c") + grad("t", PINK, CORAL, "1", "0") + grad("b", CORAL, PINK, "1", "0")
    body = loop(L, R, ICON_R, 205, "url(#t)", "url(#b)", 16, 26)
    body += influencer(*L, ICON_R, "url(#pk)", "#fff", "#fff", PINK, "#fff")
    body += brand(*R, ICON_R, "url(#co)", "#fff", "store")
    return svg(body, defs, title="Brand-Fit: magazin")


def concept_dark():
    """6. Pe fundal închis: prune adânc, pictograme și săgeți roz neon."""
    defs = grad("bg", "#2a0f24", "#14070f") + grad("ar", PINK, VIOLET, "1", "0")
    body = '<rect width="512" height="512" rx="112" fill="url(#bg)"/>'
    body += loop(L, R, 66, 180, PINK, "url(#ar)", 15, 24)
    body += influencer(*L, 66, None, PINK_LIGHT, "#2a0f24", PINK, PINK)
    body += brand(*R, 66, None, PINK_LIGHT, "landmark")
    return svg(body, defs, title="Brand-Fit: întunecat")


def concept_bag():
    """7. Brand de produs: punga de cumpărături, totul în nuanțe de roz, insignă deschisă."""
    defs = grad("pk", PINK, MAGENTA)
    body = loop(L, R, ICON_R, 205, PINK, MAGENTA, 16, 26)
    body += influencer(*L, ICON_R, "url(#pk)", "#fff", "#fff", PINK, "#fff")
    body += brand(*R, ICON_R, PINK_PALE, MAGENTA, "shopping-bag")
    return svg(body, defs, title="Brand-Fit: produs")


def lockup(mark_fn, name: str):
    """Marca alături de numele scris: „Brand” cerneală, „Fit” roz."""
    mark = mark_fn()
    inner = re.search(r"<defs>(.*?)</defs>(.*)</svg>", mark, re.S)
    defs, body = inner.group(1), inner.group(2)
    text = (
        '<text x="284" y="138" font-family="Poppins, \'Segoe UI\', Arial, sans-serif" font-size="92" font-weight="700" '
        f'letter-spacing="-3" fill="{INK}">Brand<tspan fill="{PINK}">-Fit</tspan></text>'
        f'<text x="288" y="184" font-family="Poppins, \'Segoe UI\', Arial, sans-serif" font-size="26" fill="#7a6b78">influenceri și branduri, cu dovezi</text>'
    )
    return name, svg(f'<g transform="translate(0 0) scale(0.5)">{body}</g>{text}', defs, 840, 256, "Brand-Fit")


CONCEPTS = [
    ("01-insigne", concept_badges),
    ("02-aplicatie", concept_app),
    ("03-monolinie", concept_line),
    ("04-diagonala", concept_diagonal),
    ("05-magazin", concept_store),
    ("06-intunecat", concept_dark),
    ("07-produs", concept_bag),
]


def main():
    OUT.mkdir(exist_ok=True)
    files = []
    for name, fn in CONCEPTS:
        (OUT / f"{name}.svg").write_text(fn(), encoding="utf-8")
        files.append(name)
    for fn, name in ((concept_badges, "10-lockup-insigne"), (concept_line, "11-lockup-monolinie")):
        n, s = lockup(fn, name)
        (OUT / f"{n}.svg").write_text(s, encoding="utf-8")
        files.append(n)

    marks = [f for f in files if not f.startswith("1")]
    locks = [f for f in files if f.startswith("1")]
    cards = "".join(
        f'<figure><div class="big"><img src="concepts/{f}.svg" alt=""></div><div class="small">'
        f'<img src="concepts/{f}.svg" width="64" alt=""><img src="concepts/{f}.svg" width="32" alt="">'
        f'<span class="dark"><img src="concepts/{f}.svg" width="64" alt=""></span></div><figcaption>{f}</figcaption></figure>'
        for f in marks
    )
    wide = "".join(f'<figure class="wide"><img src="concepts/{f}.svg" alt=""><figcaption>{f}</figcaption></figure>' for f in locks)
    (HERE / "index.html").write_text(
        f"""<!doctype html><meta charset="utf-8"><title>Brand-Fit: concepte de logo</title>
<style>
body{{margin:0;padding:32px;font:14px Poppins,system-ui,sans-serif;color:{INK};background:#fff}}
h1{{font-size:22px;margin:0 0 4px}} p{{margin:0 0 24px;color:#7a6b78}}
.grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:24px}}
figure{{margin:0}} .big{{background:#faf6f8;border-radius:16px;padding:16px}} .big img{{width:100%;display:block}}
.small{{display:flex;align-items:center;gap:12px;margin-top:10px}} .dark{{background:#1d1420;border-radius:10px;padding:6px;display:flex}}
figcaption{{margin-top:6px;color:#7a6b78}} .wide{{margin-top:24px}} .wide img{{width:100%;max-width:900px;display:block;background:#faf6f8;border-radius:16px}}
</style>
<h1>Brand-Fit: concepte de logo</h1>
<p>Influencer (cap de profil + cameră) și brand (instituție), legați de două săgeți: dus pe sus, întors pe jos. Pictograme Lucide (ISC).</p>
<div class="grid">{cards}</div>{wide}
""",
        encoding="utf-8",
    )
    print("\n".join(files))


if __name__ == "__main__":
    main()
