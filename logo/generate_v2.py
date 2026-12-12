"""A doua rundă de logo-uri Brand-Fit, pornind de la conceptul diagonal (04) și culorile celui întunecat (06):
temă deschisă, cele două pictograme mari și fără cercuri în spate, săgeți în unghi drept cu colțuri rotunjite.
Influencerul (cap + cameră) stă în stânga sus, brandul în dreapta jos; o săgeată merge de la influencer pe sus și
coboară la brand, cealaltă pleacă de la brand pe jos și urcă la influencer.

    python logo/generate_v2.py      # scrie logo/v2/*.svg și reface logo/index.html
"""

import math
from pathlib import Path

from generate import INK, lucide

HERE = Path(__file__).parent
OUT = HERE / "v2"

PINK = "#ff2e88"
PINK_SOFT = "#ff7ab6"
MAGENTA = "#d1146a"
VIOLET = "#8b3dff"
PLUM = "#6b1d5a"
CORAL = "#ff6a5c"


def glyph(name: str, cx: float, cy: float, size: float, stroke: str, width: float, knock: float = 0) -> str:
    """O pictogramă Lucide centrată în (cx, cy). Cu `knock` > 0 se desenează întâi un contur alb mai gros, care o
    desparte curat de ce e dedesubt (camera peste cap), fără un cerc în spate."""
    k = size / 24
    pos = f'<g transform="translate({cx - size / 2:.2f} {cy - size / 2:.2f}) scale({k:.4f})"'
    head = f'{pos} fill="none" stroke-linecap="round" stroke-linejoin="round"'
    out = ""
    if knock:
        out += f'{head} stroke="#fff" stroke-width="{(width + 2 * knock) / k:.3f}">{lucide(name)}</g>'
        # interiorul camerei, plin de alb, ca liniile capului să nu treacă prin ea
        out += f'{pos} fill="#fff"><path d="M4 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z"/></g>'
    return out + f'{head} stroke="{stroke}" stroke-width="{width / k:.3f}">{lucide(name)}</g>'


def elbow(start, corner, end, r: float, color: str, width: float, head: float) -> str:
    """Săgeată în unghi drept: de la start drept până la colț (rotunjit cu raza r), apoi drept până la end, cu vârf."""
    (x0, y0), (cx, cy), (x1, y1) = start, corner, end
    ux, uy = (cx - x0) / max(1e-9, math.hypot(cx - x0, cy - y0)), (cy - y0) / max(1e-9, math.hypot(cx - x0, cy - y0))
    vx, vy = (x1 - cx) / max(1e-9, math.hypot(x1 - cx, y1 - cy)), (y1 - cy) / max(1e-9, math.hypot(x1 - cx, y1 - cy))
    a = (cx - ux * r, cy - uy * r)
    b = (cx + vx * r, cy + vy * r)
    ang = math.atan2(vy, vx)
    w1 = (x1 - head * math.cos(ang + 0.62), y1 - head * math.sin(ang + 0.62))
    w2 = (x1 - head * math.cos(ang - 0.62), y1 - head * math.sin(ang - 0.62))
    return (
        f'<path d="M{x0:.1f} {y0:.1f} L{a[0]:.1f} {a[1]:.1f} Q{cx:.1f} {cy:.1f} {b[0]:.1f} {b[1]:.1f} L{x1:.1f} {y1:.1f}" '
        f'fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"/>'
        f'<path d="M{w1[0]:.1f} {w1[1]:.1f} L{x1:.1f} {y1:.1f} L{w2[0]:.1f} {w2[1]:.1f}" fill="none" stroke="{color}" '
        f'stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"/>'
    )


def lin(id_: str, x1, y1, x2, y2, *stops) -> str:
    """Degrade în coordonatele desenului (o linie dreaptă n-are cutie, deci objectBoundingBox nu merge)."""
    s = "".join(f'<stop offset="{i / (len(stops) - 1):.2f}" stop-color="{c}"/>' for i, c in enumerate(stops))
    return f'<linearGradient id="{id_}" gradientUnits="userSpaceOnUse" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}">{s}</linearGradient>'


def mark(
    brand_icon: str = "landmark",
    infl=(PINK, MAGENTA),
    brand=(VIOLET, PLUM),
    top=(PINK, VIOLET),
    bottom=(VIOLET, PINK),
    r: float = 34,
    stroke: float = 15,
    arrow_w: float = 16,
    tile: str | None = None,
    camera_color: str | None = None,
) -> tuple[str, str]:
    """Marca 512 × 512: (defs, conținut)."""
    A, B, S = (150, 150), (362, 362), 232  # centrele pictogramelor și mărimea lor
    g, e = 26, S * 0.42  # distanța săgeților față de pictograme; „raza” vizibilă a unei pictograme
    defs = (
        lin("gi", A[0] - S / 2, A[1] - S / 2, A[0] + S / 2, A[1] + S / 2, *infl)
        + lin("gb", B[0] - S / 2, B[1] - S / 2, B[0] + S / 2, B[1] + S / 2, *brand)
        + lin("gt", A[0] + e, A[1], B[0], B[1] - e, *top)
        + lin("gd", B[0] - e, B[1], A[0], A[1] + e, *bottom)
    )
    body = f'<rect x="12" y="12" width="488" height="488" rx="112" fill="{tile}"/>' if tile else ""
    # săgeata de sus: din dreapta capului, prin colțul gol din dreapta sus, apoi în jos până la brand
    body += elbow((A[0] + e + g, A[1] - 6), (B[0], A[1] - 6), (B[0], B[1] - e - g), r, "url(#gt)", arrow_w, 28)
    # săgeata de jos: din stânga brandului, prin colțul din stânga jos, apoi în sus până la influencer
    body += elbow((B[0] - e - g, B[1] + 6), (A[0], B[1] + 6), (A[0], A[1] + e + g), r, "url(#gd)", arrow_w, 28)
    body += glyph("user-round", A[0] + 8, A[1] + 8, S * 0.9, "url(#gi)", stroke)
    body += glyph("camera", A[0] - S * 0.3, A[1] - S * 0.31, S * 0.4, camera_color or "url(#gi)", stroke * 0.72, knock=10)
    body += glyph(brand_icon, B[0], B[1], S * 0.94, "url(#gb)", stroke)
    return defs, body


def svg(defs: str, body: str, w: int = 512, h: int = 512, title: str = "Brand-Fit") -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" role="img" aria-label="{title}">'
        f"<title>{title}</title><defs>{defs}</defs>{body}</svg>\n"
    )


def lockup(defs: str, body: str, title: str) -> str:
    text = (
        '<text x="292" y="146" font-family="Poppins, \'Segoe UI\', Arial, sans-serif" font-size="96" font-weight="700" '
        f'letter-spacing="-3" fill="{INK}">Brand<tspan fill="{PINK}">-Fit</tspan></text>'
        '<text x="296" y="192" font-family="Poppins, \'Segoe UI\', Arial, sans-serif" font-size="26" fill="#7a6b78">influenceri și branduri, cu dovezi</text>'
    )
    return svg(defs, f'<g transform="scale(0.5)">{body}</g>{text}', 860, 256, title)


VARIANTS = {
    "a-banca": dict(),
    "b-banca-colturi-drepte": dict(r=12),
    "c-cladire": dict(brand_icon="building"),
    "d-magazin": dict(brand_icon="store", brand=(CORAL, MAGENTA), top=(PINK, CORAL), bottom=(CORAL, PINK)),
    "e-roz": dict(brand=(MAGENTA, PLUM), top=(PINK_SOFT, PINK), bottom=(MAGENTA, PINK), camera_color=PLUM),
    "f-subtire": dict(stroke=11, arrow_w=12, r=28),
    "g-placa-deschisa": dict(tile="#fff0f6"),
    "h-servieta": dict(brand_icon="briefcase-business"),
}


def main():
    OUT.mkdir(exist_ok=True)
    names = []
    for name, opts in VARIANTS.items():
        d, b = mark(**opts)
        (OUT / f"{name}.svg").write_text(svg(d, b, title=f"Brand-Fit: {name}"), encoding="utf-8")
        names.append(name)
    for name in ("a-banca", "d-magazin"):
        d, b = mark(**VARIANTS[name])
        (OUT / f"lockup-{name}.svg").write_text(lockup(d, b, "Brand-Fit"), encoding="utf-8")

    cards = "".join(
        f'<figure><div class="big"><img src="v2/{n}.svg" alt=""></div><div class="small">'
        f'<img src="v2/{n}.svg" width="64" alt=""><img src="v2/{n}.svg" width="32" alt=""><img src="v2/{n}.svg" width="16" alt=""></div>'
        f"<figcaption>{n}</figcaption></figure>"
        for n in names
    )
    wide = "".join(f'<figure class="wide"><img src="v2/lockup-{n}.svg" alt=""><figcaption>lockup-{n}</figcaption></figure>' for n in ("a-banca", "d-magazin"))
    (HERE / "index.html").write_text(
        f"""<!doctype html><meta charset="utf-8"><title>Brand-Fit: concepte de logo</title>
<style>
body{{margin:0;padding:32px;font:14px Poppins,system-ui,sans-serif;color:{INK};background:#fff}}
h1{{font-size:22px;margin:0 0 4px}} h2{{font-size:18px;margin:40px 0 4px}} p{{margin:0 0 24px;color:#7a6b78}}
.grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:24px}}
figure{{margin:0}} .big{{background:#fff;border:1px solid #f1e6ec;border-radius:16px;padding:12px}} .big img{{width:100%;display:block}}
.small{{display:flex;align-items:center;gap:14px;margin-top:10px}}
figcaption{{margin-top:6px;color:#7a6b78}} .wide{{margin-top:20px}} .wide img{{width:100%;max-width:860px;display:block;border:1px solid #f1e6ec;border-radius:16px}}
a{{color:{PINK}}}
</style>
<h1>Brand-Fit: concepte de logo, runda 2</h1>
<p>Din conceptul diagonal: temă deschisă, pictograme mari fără cercuri, săgeți în unghi drept (dus pe sus, întors pe jos). Pictograme Lucide (ISC).</p>
<div class="grid">{cards}</div>{wide}
<h2>Runda 1</h2><p><a href="concepts/04-diagonala.svg">04-diagonala</a> · <a href="concepts/06-intunecat.svg">06-intunecat</a> · celelalte în <code>logo/concepts/</code></p>
""",
        encoding="utf-8",
    )
    print("\n".join(names))


if __name__ == "__main__":
    main()
