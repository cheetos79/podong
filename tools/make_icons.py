# 로고(인장 모양)와 앱 아이콘 만들기. 사용: python tools/make_icons.py
# 같은 도형 정의로 SVG와 PNG를 함께 만든다. 글자는 글꼴 없이 사각형과 고리로 그린다.
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "icons"
GREEN, IVORY, GOLD = "#0F3D2E", "#F4EFE4", "#C6A462"

# 글자 한 칸(100x100) 안의 획. 사각형은 (x0, y0, x1, y1), 고리는 ("ring", cx, cy, 바깥 rx, 바깥 ry, 두께)
PO = [(14, 9, 86, 18), (14, 44, 86, 53), (30, 9, 39, 53), (61, 9, 70, 53), (45.5, 65, 54.5, 91), (8, 82, 92, 91)]
DONG = [(17, 6, 84, 15), (17, 6, 26, 35), (17, 26, 84, 35), (45.5, 41, 54.5, 57), (8, 48, 92, 57),
        ("ring", 50, 78, 23, 15, 9)]


def shapes(size, block):
    cell = size * block / 2.26
    gap = cell * 0.26
    start = (size - (2 * cell + gap)) / 2
    k = cell / 100
    out = []
    for i, glyph in enumerate([PO, DONG, PO, DONG]):
        ox = start + (i % 2) * (cell + gap)
        oy = start + (i // 2) * (cell + gap)
        for s in glyph:
            if s[0] == "ring":
                out.append(("ring", ox + s[1] * k, oy + s[2] * k, s[3] * k, s[4] * k, s[5] * k))
            else:
                out.append(("rect", ox + s[0] * k, oy + s[1] * k, ox + s[2] * k, oy + s[3] * k))
    return out


def ellipse_path(cx, cy, a, b):
    return f"M{cx - a:.2f} {cy:.2f}a{a:.2f} {b:.2f} 0 1 0 {2 * a:.2f} 0a{a:.2f} {b:.2f} 0 1 0 {-2 * a:.2f} 0Z"


def svg(size=512, block=0.62):
    r = size * 0.23
    inset = size * 0.06
    parts = [
        f'<rect width="{size}" height="{size}" rx="{r:.1f}" fill="{GREEN}"/>',
        f'<rect x="{inset:.1f}" y="{inset:.1f}" width="{size - 2 * inset:.1f}" height="{size - 2 * inset:.1f}" '
        f'rx="{r - inset * 0.7:.1f}" fill="none" stroke="{GOLD}" stroke-width="{size * 0.011:.1f}"/>',
    ]
    for s in shapes(size, block):
        if s[0] == "rect":
            parts.append(f'<rect x="{s[1]:.2f}" y="{s[2]:.2f}" width="{s[3] - s[1]:.2f}" '
                         f'height="{s[4] - s[2]:.2f}" fill="{IVORY}"/>')
        else:
            _, cx, cy, rx, ry, t = s
            d = ellipse_path(cx, cy, rx, ry) + ellipse_path(cx, cy, rx - t, ry - t)
            parts.append(f'<path fill="{IVORY}" fill-rule="evenodd" d="{d}"/>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" role="img" aria-label="포동포동">\n'
            + "\n".join(parts) + "\n</svg>\n")


def png(size, block, rounded, frame):
    ss = 4
    S = size * ss
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = S * 0.23
    if rounded:
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=r, fill=GREEN)
    else:
        d.rectangle([0, 0, S, S], fill=GREEN)
    if frame:
        inset = S * 0.06
        d.rounded_rectangle([inset, inset, S - 1 - inset, S - 1 - inset], radius=r - inset * 0.7,
                            outline=GOLD, width=max(1, round(S * 0.011)))
    for s in shapes(S, block):
        if s[0] == "rect":
            d.rectangle([s[1], s[2], s[3], s[4]], fill=IVORY)
        else:
            _, cx, cy, rx, ry, t = s
            d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=IVORY)
            d.ellipse([cx - rx + t, cy - ry + t, cx + rx - t, cy + ry - t], fill=GREEN)
    return img.resize((size, size), Image.LANCZOS)


(OUT / "mark.svg").write_text(svg(), encoding="utf-8")
(OUT / "icon.svg").write_text(svg(), encoding="utf-8")
png(192, 0.62, True, True).save(OUT / "icon-192.png")
png(512, 0.62, True, True).save(OUT / "icon-512.png")
png(512, 0.50, False, False).convert("RGB").save(OUT / "icon-maskable-512.png")
png(1024, 0.62, True, True).save(OUT / "logo-1024.png")
print("ok", sorted(p.name for p in OUT.iterdir()))
