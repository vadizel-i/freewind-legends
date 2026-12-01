import sys
from PIL import Image


def lum(c):
    def f(v):
        v = v / 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = c
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)


def contrast(a, b):
    la, lb = lum(a), lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def patch(im, cx, cy, r=6):
    px = []
    for x in range(cx - r, cx + r):
        for y in range(cy - r, cy + r):
            px.append(im.getpixel((x, y)))
    px.sort(key=lambda p: sum(p))
    return px[len(px) // 2]


def hexc(c):
    return "#%02x%02x%02x" % c


def palette(im, n=8):
    q = im.quantize(colors=n, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette()[: n * 3]
    counts = sorted(q.getcolors(), reverse=True)
    out = []
    total = sum(c for c, _ in counts)
    for cnt, idx in counts:
        out.append((hexc(tuple(pal[idx * 3: idx * 3 + 3])), round(100 * cnt / total)))
    return out


for path in sys.argv[1:]:
    im = Image.open(path).convert("RGB")
    w, h = im.size
    print("FILE", path.split("/")[-1], "size", w, h)
    print(" whole", palette(im))
    lower = im.crop((0, int(h * 0.45), w, h))
    print(" lower55%", palette(lower, 6))
    top = im.crop((0, 0, w, int(h * 0.3)))
    print(" top30%", palette(top, 5))

im = Image.open(sys.argv[1]).convert("RGB")
w, h = im.size
sx, sy = w / 941, h / 1672
slime = patch(im, int(300 * sx), int(640 * sy))
slime_hi = patch(im, int(270 * sx), int(610 * sy))
grass = patch(im, int(520 * sx), int(560 * sy))
grass2 = patch(im, int(150 * sx), int(760 * sy))
print("slime body", hexc(slime), "slime hi", hexc(slime_hi))
print("grass a", hexc(grass), "grass b", hexc(grass2))
print("contrast slime/grass a", round(contrast(slime, grass), 2))
print("contrast slime/grass b", round(contrast(slime, grass2), 2))
