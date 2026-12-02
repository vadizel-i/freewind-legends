import os
import sys

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage


def cutout(path):
    im = Image.open(path).convert("RGB")
    a = np.asarray(im).astype(np.int16)
    h, w, _ = a.shape
    border = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    bg = np.median(border, axis=0)
    dist = np.abs(a - bg).max(axis=2)
    near = dist < 18
    lab, n = ndimage.label(near)
    edge_labels = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])))
    edge_labels.discard(0)
    sizes_all = ndimage.sum(near, lab, range(1, n + 1))
    big = [i + 1 for i, s in enumerate(sizes_all) if s > 0.01 * h * w]
    bgmask = np.isin(lab, list(edge_labels) + big)
    fg = ~bgmask
    fg = ndimage.binary_opening(fg, iterations=1)
    lab2, n2 = ndimage.label(fg)
    if n2 > 1:
        sizes = ndimage.sum(fg, lab2, range(1, n2 + 1))
        keep = [i + 1 for i, s in enumerate(sizes) if s > 0.002 * h * w]
        fg = np.isin(lab2, keep)
    holes = ndimage.binary_fill_holes(fg) & ~fg
    hl, hn = ndimage.label(holes)
    if hn:
        hs = ndimage.sum(holes, hl, range(1, hn + 1))
        small = [i + 1 for i, s in enumerate(hs) if s < 0.004 * h * w]
        fg = fg | np.isin(hl, small)
    er = ndimage.binary_erosion(fg, iterations=1)
    alpha = Image.fromarray((er * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.9))
    rgba = im.convert("RGBA")
    rgba.putalpha(alpha)
    bbox = rgba.getchannel("A").point(lambda v: 255 if v > 20 else 0).getbbox()
    return rgba, bbox, tuple(int(x) for x in bg), (w, h)


def main():
    OUT = sys.argv[1]
    os.makedirs(OUT, exist_ok=True)
    pairs = [a.split("=", 1) for a in sys.argv[2:]]
    results = []
    for name, path in pairs:
        rgba, bbox, bg, size = cutout(path)
        pad = 8
        x0, y0, x1, y1 = bbox
        x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
        x1, y1 = min(size[0], x1 + pad), min(size[1], y1 + pad)
        crop = rgba.crop((x0, y0, x1, y1))
        crop.save(os.path.join(OUT, name + ".png"))
        print(name, "src", size, "bg", bg, "cropped", crop.size)
        results.append((name, crop))

    H = 360
    sheets = []
    for label, color in (("grass", (169, 164, 68)), ("dark", (60, 55, 50))):
        tiles = []
        for name, im in results:
            s = H / im.height
            t = im.resize((max(1, int(im.width * s)), H), Image.LANCZOS)
            tile = Image.new("RGBA", (t.width + 20, H + 20), color + (255,))
            tile.alpha_composite(t, (10, 10))
            tiles.append(tile)
        W = sum(t.width for t in tiles)
        sheet = Image.new("RGBA", (W, H + 20), color + (255,))
        x = 0
        for t in tiles:
            sheet.paste(t, (x, 0))
            x += t.width
        sheets.append(sheet)
    total = Image.new("RGB", (max(s.width for s in sheets), sum(s.height for s in sheets)))
    y = 0
    for s in sheets:
        total.paste(s.convert("RGB"), (0, y))
        y += s.height
    total.save(os.path.join(OUT, "_contact_sheet.png"))
    print("sheet", total.size)


if __name__ == "__main__":
    main()
