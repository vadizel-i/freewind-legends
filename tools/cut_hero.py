"""Нарезка героя из art_in/<hero>_pose.png (целиком, A-поза) и <hero>_noarms.png (без рук, совмещены с pose).

Запуск:  python tools/cut_hero.py aren|mira|naia|brute [--out assets] [--debug DIR]
(у мобов имена частей — prefix/names в словаре HEROES: brute3_torso, brute3_club, brute3_armb, brute3_legl/legr)

Результат (все части одного масштаба S, одна текстура = одна часть):
  <hero>3_torso  — noarms без ног ниже подола (граница — нижний край каймы подола, по столбцам);
  <hero>3_armf / <hero>3_armb — руки из pose: от края накидки до кисти + продление верха рукава на ~18%
                  (отражение ткани вдоль оси руки, только внутри силуэта торса — рука идёт под торс);
  <hero>3_legl / <hero>3_legr — ноги из pose от подола вниз + продление верха вверх (вертикальное отражение).
Печатает pivot / attach / hold / foot / hip в пикселях текстур (для config.rig). Белый фон — tools/cutout.py.
"""
import argparse
import json
import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

sys.path.insert(0, os.path.dirname(__file__))
from cutout import cutout  # noqa: E402

# Параметры героев (px исходной картинки 1024×1536). hem — полоса поиска каймы подола; split_x — граница ног.
HEROES = {
    'aren': dict(S=0.44, hem=(985, 1110), split_x=512, arm_top_y=683, ext_arm=0.18, ext_leg=0.17,
                 fist='L'),   # кулак с дыркой — на экране слева
    # braid — нижняя часть косы слева: на pose рука закрывает её, поэтому коса отдельная часть под рукой
    'mira': dict(S=0.445, hem=(1000, 1170), split_x='auto', arm_top_y=683, ext_arm=0.18, ext_leg=0.17, fist='L',
                 braid=dict(x_max=418, y_min=690, y_max=835, overlap=14)),
    # Naia: посох на картинке отдельно справа (x ≥ xmax) — не берём (в config.rig он отдельный: naia_staff2).
    # Подол — нижний край мантии, ниже только сапоги. hairback — длинные волосы слева лежат за рукой: часть под рукой.
    'naia': dict(S=0.48, hem=(1230, 1420), split_x='auto', arm_top_y=690, ext_arm=0.18, ext_leg=0.17, fist='L', leg_pivot_up=129, xmax=842, staff_box=(770, 0, 1024, 650),
                 braid=dict(mode='geom', x_max=395, y_min=590, y_max=1010, overlap=14)),
    # Мобы (арт 1254×1254). Кабан: торс — до низа лиственного пояса; рука с дубиной слева (armFront = club),
    # правая с кулаком — armBack. arm_axis — окно плеча для оси/пивота руки (у руки с дубиной иначе ось уводит дубина).
    # arm_below_x — «ниже подола» вычитается из рук только над ногами (дубина и кулак свисают ниже пояса сбоку).
    'brute': dict(S=0.45, hem=(820, 1020), split_x=650, leg_x=(330, 1010), arm_top_y=0, ext_arm=0.30, ext_leg=0.17,
                  fist='L', prefix='brute3', names=dict(armf='club'), arm_below_x=(380, 960),
                  arm_axis=dict(L=(285, 0, 1254, 1254))),
    # Страж (лицом к камере, симметричен): торс — noarms до низа лиственной юбки (граница — низ зелёного по столбцам),
    # руки armL/armR (экранные слева/справа), ноги — из pose ниже юбки.
    'guardian': dict(S=0.45, hem=(800, 1010), split_x=585, leg_x=(200, 1010), arm_top_y=445, ext_arm=0.25, ext_leg=0.17,
                     fist='L', prefix='guardian3', names=dict(armf='arml', armb='armr'), arm_below_x=(330, 930)),
}


def premult_resize(img, S):
    a = np.asarray(img.convert('RGBA')).astype(np.float32)
    a[..., :3] *= a[..., 3:4] / 255.0
    w, h = max(1, round(img.width * S)), max(1, round(img.height * S))
    ch = [np.asarray(Image.fromarray(a[..., i]).resize((w, h), Image.LANCZOS)) for i in range(4)]
    out = np.stack(ch, axis=-1)
    al = np.clip(out[..., 3:4], 0, 255)
    rgb = np.where(al > 0.5, out[..., :3] / np.maximum(al, 1) * 255.0, 0)
    return Image.fromarray(np.concatenate([np.clip(rgb, 0, 255), al], axis=-1).astype(np.uint8), 'RGBA')


def keep_big(mask, n, min_px=800):
    lab, k = ndi.label(mask)
    sz = ndi.sum(mask, lab, range(1, k + 1))
    order = np.argsort(sz)[::-1][:n]
    comps = [lab == (i + 1) for i in order if sz[i] >= min_px]
    return comps


def disk(r):
    y, x = np.ogrid[-r:r + 1, -r:r + 1]
    return x * x + y * y <= r * r


def nearest_fill(rgb, mask):
    idx = ndi.distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return rgb[idx[0], idx[1]]


def bilinear(img, ys, xs):
    out = np.zeros(ys.shape + (img.shape[2],), np.float32)
    for c in range(img.shape[2]):
        out[..., c] = ndi.map_coordinates(img[..., c].astype(np.float32), [ys, xs], order=1, mode='nearest')
    return out


def extend_arm(rgb, M, torso_in, ext_frac, axis_mask=None):
    """Продлить верх рукава вдоль оси руки отражением ткани. Возвращает (маска E, цвета, ось u, L, пивот).
    axis_mask — где брать ось и верхний край (без дубины в кулаке)."""
    Ma = M if axis_mask is None else (M & axis_mask)
    ys, xs = np.nonzero(Ma)
    pts = np.stack([xs, ys], 1).astype(np.float64)
    c = pts.mean(0)
    u = np.linalg.svd(pts - c, full_matrices=False)[2][0]
    if u[1] > 0:
        u = -u                                   # u — к плечу (вверх по руке)
    v = np.array([-u[1], u[0]])
    s = (pts - c) @ u
    w = (pts - c) @ v
    L = s.max() - s.min()
    ext = ext_frac * L
    wi = np.round(w).astype(int)
    wmin, wmax = wi.min(), wi.max()
    top = np.full(wmax - wmin + 1, -1e9)
    np.maximum.at(top, wi - wmin, s)
    top[top < -1e8] = np.nan
    # верх держим по скользящему максимуму, чтобы рваный край не давал дыр
    topf = np.array([np.nanmax(top[max(0, i - 2):i + 3]) if np.isfinite(top[max(0, i - 2):i + 3]).any() else np.nan
                     for i in range(len(top))])
    # окно вокруг руки
    H, W = M.shape
    gy, gx = np.mgrid[0:H, 0:W]
    ss = (gx - c[0]) * u[0] + (gy - c[1]) * u[1]
    ww = (gx - c[0]) * v[0] + (gy - c[1]) * v[1]
    wb = np.round(ww).astype(int) - wmin
    ok = (wb >= 0) & (wb < len(topf))
    tp = np.full(M.shape, np.nan)
    tp[ok] = topf[wb[ok]]
    dist = ss - tp                                # >0 — выше края рукава
    E = ok & np.isfinite(tp) & (dist > 0) & (dist <= ext) & torso_in & ~M
    src_s = tp - dist - 6.0
    sx = c[0] + src_s * u[0] + ww * v[0]
    sy = c[1] + src_s * u[1] + ww * v[1]
    F = nearest_fill(rgb, M)
    cols = np.zeros(M.shape + (3,), np.float32)
    cols[E] = bilinear(F, sy[E], sx[E])
    # пивот: чуть выше края рукава, по центру верхних столбцов
    band = np.isfinite(topf) & (topf >= np.nanmax(topf) - 25)
    wc = (np.nonzero(band)[0] * 1.0).mean() + wmin
    s_piv = np.nanmean(topf[band]) + 0.35 * ext
    piv = c + s_piv * u + wc * v
    return E, cols, u, L, piv, ext


def extend_leg(rgb, M, torso_in, ext_frac, pivot_up=None):
    ys, xs = np.nonzero(M)
    top = np.full(M.shape[1], -1, int)
    for x in np.unique(xs):
        top[x] = ys[xs == x].min()
    H, W = M.shape
    L = ys.max() - ys.min()
    ext = int(round(ext_frac * L))
    F = nearest_fill(rgb, M)
    E = np.zeros(M.shape, bool)
    cols = np.zeros(M.shape + (3,), np.float32)
    for x in np.unique(xs):
        t = top[x]
        for d in range(1, ext + 1):
            y = t - d
            if y < 0 or not torso_in[y, x]:
                continue
            E[y, x] = True
            cols[y, x] = F[min(H - 1, t + d + 4), x]
    # бедро: центр ширины ноги на 60 px ниже подола по X, чуть выше медианного края подола по Y (под туникой)
    t_med = float(np.median(top[np.unique(xs)]))
    row = xs[ys == int(t_med) + 60]
    piv = np.array([(row.min() + row.max()) / 2, t_med - (pivot_up if pivot_up else 0.3 * ext)])
    return E, cols, L, piv, ext


def bbox_of(alpha, pad=3):
    ys, xs = np.nonzero(alpha > 20)
    return (max(0, xs.min() - pad), max(0, ys.min() - pad), xs.max() + 1 + pad, ys.max() + 1 + pad)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('hero')
    ap.add_argument('--out', default='assets')
    ap.add_argument('--debug', default=None)
    ap.add_argument('--in', dest='src', default='art_in')
    a = ap.parse_args()
    cfg = HEROES[a.hero]
    S = cfg['S']
    pre = cfg.get('prefix', f'{a.hero}3')

    def pn(key):                                       # имя файла части: <prefix>_<key>, у мобов armf → club
        return f"{pre}_{cfg.get('names', {}).get(key, key)}"
    P, _, _, _ = cutout(f'{a.src}/{a.hero}_pose.png')
    N, _, _, _ = cutout(f'{a.src}/{a.hero}_noarms.png')
    if N.size != P.size:
        n2 = Image.new('RGBA', P.size, (0, 0, 0, 0))
        n2.paste(N, (0, 0))
        N = n2
    # cutout.py заливает мелкие замкнутые просветы фона (между рукой и телом) белым — убираем крупные белые пятна
    # (блики глаз мелкие и остаются)
    for im in (P, N):
        a_ = np.asarray(im).copy()
        white = (a_[..., :3].min(axis=2) >= 238) & (a_[..., 3] > 0)
        lab_, n_ = ndi.label(white)
        if n_:
            sz_ = ndi.sum(white, lab_, range(1, n_ + 1))
            big_ = np.isin(lab_, [i + 1 for i, v in enumerate(sz_) if v > 80])
            a_[ndi.binary_dilation(big_, iterations=1), 3] = 0
            im.paste(Image.fromarray(a_), (0, 0))
    if cfg.get('xmax'):
        for im in (P, N):
            al = np.asarray(im.getchannel('A')).copy(); al[:, cfg['xmax']:] = 0
            if cfg.get('staff_box'):
                x0, y0, x1, y1 = cfg['staff_box']; al[y0:y1, x0:x1] = 0
            im.putalpha(Image.fromarray(al))
    pa = np.asarray(P.getchannel('A')); na = np.asarray(N.getchannel('A'))
    prgb = np.asarray(P.convert('RGB')).astype(np.float32)
    nrgb = np.asarray(N.convert('RGB')).astype(np.float32)
    H, W = pa.shape
    gy, gx = np.mgrid[0:H, 0:W]
    out = {}

    # --- линия подола: нижний край каймы по столбцам
    r0, r1 = cfg['hem']
    # ткань туники и каймы (кремовая, жёлтая, оливковая) против штанов: у штанов G/R ≈ 0.65, у подола ≥ 0.75
    cr, cg = nrgb[..., 0], nrgb[..., 1]
    cream = (na > 200) & (cr > 90) & (cg >= 0.74 * cr)
    cut = np.full(W, np.nan)
    for x in range(W):
        ys = np.nonzero(cream[r0:r1, x])[0]
        if len(ys):
            cut[x] = r0 + ys.max() + 1
    good = np.nonzero(np.isfinite(cut))[0]
    cut = np.interp(np.arange(W), good, cut[good])          # снаружи — ближайшее значение
    cut = ndi.median_filter(cut, size=5, mode='nearest')
    cutm = np.round(cut).astype(int)
    below = gy >= cutm[None, :]
    braid = None
    na_t = na.copy()                                  # силуэт торса без косы (для вычитания рук)
    br = cfg.get('braid')
    if br:
        def hairlike(rgb, a):
            r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
            return (a > 100) & (r > 110) & (g < 0.56 * r) & (b < 0.34 * r)
        reg = (gx < br['x_max']) & (gy < br['y_max'])
        if br.get('mode') == 'geom':
            # светлые волосы: слева от тела, не синяя/бирюзовая мантия (B > R), не коричневое (R < 200), не золотая кайма
            r, g, b = nrgb[..., 0], nrgb[..., 1], nrgb[..., 2]
            # у волос B/R 0.62–0.78 и R−G ≈ 41–47; у сумки/пояса B/R < 0.45, у кремовой ткани R−G ≈ 20
            # слева от тела всё, что не синее/бирюзовое (B ≥ R−12) и не коричневое/золотое (B < 0.5 R), — волосы
            hairlike = lambda rgb, a: (a > 100) & ~(b > r - 12) & ~(b < 0.5 * r)  # noqa: E731
        hair = hairlike(nrgb, na) & reg & (gy >= br['y_min'])
        hair = keep_big(hair, 1, 500)[0]
        B = ndi.binary_dilation(hair, iterations=1) & (na > 20) & reg & (gy >= br['y_min'])
        ov = (gy >= br['y_min'] - br['overlap'])
        piece = (ndi.binary_dilation(hair, iterations=2) & (na > 20) & reg & ov)
        # коса на pose видна только там, где её не закрывает рука и нет просвета: просвет (фон на pose) в части не берём
        piece &= (pa > 100)
        braid = dict(B=B, piece=piece)
        na_t = np.where(B, 0, na)
    torso_m = (na_t > 20) & ~below
    out['cut_y_range'] = [int(cutm[good].min()), int(cutm[good].max())]

    # --- руки: pose минус силуэт noarms
    nm = ndi.binary_erosion(na_t > 128, iterations=2)
    pose_hair = np.zeros_like(pa, bool)
    if br:                                            # косу, видимую рядом с рукавом, рисует часть braid, не рука
        pr, pg, pb = prgb[..., 0], prgb[..., 1], prgb[..., 2]
        pose_hair = (pr > 110) & (pg < 0.56 * pr) & (pb < 0.34 * pr) & (gx < br['x_max']) & (gy < 800)
        olive = (pr < 200) & (pg > 0.8 * pr) & (pb < 0.6 * pr) & (gx < br['x_max'])   # туника рядом с рукавом
        # выше 780 рука — только светлая ткань и кожа (B/R > 0.45): не туника, не коса, не кайма накидки
        notsleeve = ~((pr > 190) & (pb > 0.45 * pr)) & (gy < 780)
        pose_hair = ndi.binary_dilation(pose_hair | olive | notsleeve, iterations=1) & (gy < 780)
    if br and br.get('mode') == 'geom':
        # в области косы/волос рука — только то, что на pose отличается от noarms (волосы там одинаковые)
        D = ndi.binary_opening(np.abs(prgb - nrgb).max(axis=2) > 14, iterations=2)
        pose_hair = braid['B'] & ~D
    blue = np.zeros_like(pa, bool)
    if br and br.get('mode') == 'geom':
        blue = ndi.binary_dilation((prgb[..., 2] > 1.3 * prgb[..., 0]) & (prgb[..., 2] > prgb[..., 1]), iterations=1)  # синий край накидки
    below_a = below
    if cfg.get('arm_below_x'):
        bx0, bx1 = cfg['arm_below_x']; below_a = below & (gx > bx0) & (gx < bx1)
    A0 = ndi.binary_opening((pa > 128) & ~nm & ~below_a & ~pose_hair & ~blue, iterations=2)
    if br and br.get('mode') == 'geom':      # дыры там, где ткань рукава и волосы одного цвета, — закрыть
        A0 = ndi.binary_fill_holes(ndi.binary_closing(A0, iterations=5)) & (pa > 128) & ~nm & ~below & ~blue
    comps = keep_big(A0, 2)
    assert len(comps) == 2, 'не нашёл две руки'
    comps.sort(key=lambda m: np.nonzero(m)[1].mean())
    torso_in = ndi.binary_erosion(na_t > 128, iterations=2)
    arms = {}
    for name, M in zip(('L', 'R'), comps):
        M = M & (gy >= cfg['arm_top_y'])                      # без обрезка накидки, торчащего вверх над рукавом
        am = None
        if cfg.get('arm_axis', {}).get(name):
            x0, y0, x1, y1 = cfg['arm_axis'][name]; am = (gx >= x0) & (gx < x1) & (gy >= y0) & (gy < y1)
        E, cols, u, L, piv, ext = extend_arm(prgb, M, torso_in, cfg['ext_arm'], am)
        arms[name] = dict(M=M, E=E, cols=cols, piv=piv, u=u, L=L, ext=ext)

    # --- ноги: pose от подола вниз, разделены по split_x
    lx0, lx1 = cfg.get('leg_x', (260, 800))
    legM = (pa > 128) & below & (gx > lx0) & (gx < lx1)
    legM &= ~(arms['L']['M'] | arms['R']['M'])
    lab = ndi.binary_opening(legM, iterations=2)
    legs = {}
    torso_cover = ndi.binary_erosion(torso_m, iterations=2)
    split = cfg['split_x']
    if split == 'auto':                     # щель между ногами: столбец, пустой в большинстве строк ниже подола
        band = ~(na[1150:1400] > 20)[:, 430:620]
        score = band.sum(0)
        best = np.nonzero(score >= score.max() - 3)[0]
        split = 430 + int(best.mean())
        print('split_x', split)
    for name, sel in (('L', gx < split), ('R', gx >= split)):
        M = lab & sel
        M = keep_big(M, 1, 3000)[0]
        E, cols, L, piv, ext = extend_leg(prgb, M, torso_cover, cfg['ext_leg'], cfg.get('leg_pivot_up'))
        legs[name] = dict(M=M, E=E, cols=cols, piv=piv, L=L, ext=ext)

    if not cfg.get('leg_pivot_up'):               # бёдра на одной высоте (подол слева и справа разный)
        hy = (legs['L']['piv'][1] + legs['R']['piv'][1]) / 2
        legs['L']['piv'][1] = legs['R']['piv'][1] = hy

    # --- сохранение частей
    def save_part(key, M, E, cols):
        rgba = np.zeros((H, W, 4), np.uint8)
        rgba[..., :3] = np.clip(prgb, 0, 255).astype(np.uint8)
        al = np.where(M, np.asarray(P.getchannel('A')), 0)
        if E is not None:
            rgba[E, :3] = np.clip(cols[E], 0, 255).astype(np.uint8)
            al = np.where(E, 255, al)
        # мягкая кромка у продления не нужна (под торсом); у видимой части — родная альфа pose
        lab_, n_ = ndi.label(al > 0)                  # случайные островки продления (вне руки) — убрать
        if n_ > 1:
            sz_ = ndi.sum(al > 0, lab_, range(1, n_ + 1))
            al = np.where(lab_ == (int(np.argmax(sz_)) + 1), al, 0)
        rgba[..., 3] = al
        box = bbox_of(al)
        crop = Image.fromarray(rgba).crop(box)
        small = premult_resize(crop, S)
        small.save(os.path.join(a.out, f'{key}.png'))
        return box, small.size

    boxes = {}
    nrgba = np.asarray(N).copy()
    nrgba[..., 3] = np.where(torso_m, na, 0)
    if braid:
        pass                                          # коса — под рукой, под торсом: часть braid
        bm = braid['piece']
        brgba = np.asarray(N).copy()
        brgba[..., 3] = np.where(bm, na, 0)
        bbox_b = bbox_of(brgba[..., 3])
        bsmall = premult_resize(Image.fromarray(brgba).crop(bbox_b), S)
        bsmall.save(os.path.join(a.out, pn('braid') + '.png'))
        bys, bxs = np.nonzero(braid['B'])
        top = bys < bys.min() + 20
        bpiv = (float(bxs[top].mean()), float(br['y_min']))
    tbox = bbox_of(nrgba[..., 3])
    tsmall = premult_resize(Image.fromarray(nrgba).crop(tbox), S)
    tsmall.save(os.path.join(a.out, pn('torso') + '.png'))
    boxes['torso'] = (tbox, tsmall.size)

    fist, open_ = ('L', 'R') if cfg['fist'] == 'L' else ('R', 'L')
    boxes['armf'] = save_part(pn('armf'), arms[fist]['M'], arms[fist]['E'], arms[fist]['cols'])
    boxes['armb'] = save_part(pn('armb'), arms[open_]['M'], arms[open_]['E'], arms[open_]['cols'])
    boxes['legl'] = save_part(pn('legl'), legs['L']['M'], legs['L']['E'], legs['L']['cols'])
    boxes['legr'] = save_part(pn('legr'), legs['R']['M'], legs['R']['E'], legs['R']['cols'])

    # референс для ?lab (config.rig.*.ref): вся поза того же масштаба, прозрачный фон, канва исходной картинки
    premult_resize(P, S).save(os.path.join(a.out, f'{a.hero}_pose.png'))

    # --- точки (px текстур)
    def to_tex(box, p):
        return [round((p[0] - box[0]) * S, 1), round((p[1] - box[1]) * S, 1)]
    meas = {}
    meas['torso_size'] = boxes['torso'][1]
    ys, xs = np.nonzero(pa > 128)
    foot_x = (xs[ys > ys.max() - 60].min() + xs[ys > ys.max() - 60].max()) / 2
    foot_y = ys.max() - 4
    head_y = ys.min()
    meas['pose_head_y'] = int(head_y); meas['pose_foot'] = [round(float(foot_x), 1), int(foot_y)]
    meas['foot'] = to_tex(tbox, (foot_x, foot_y))
    hip_y = foot_y - 0.336 * (foot_y - head_y)
    meas['hip'] = to_tex(tbox, (foot_x, hip_y))
    meas['height_tex'] = round((foot_y - head_y) * S, 1)
    for key, nm_ in (('armf', fist), ('armb', open_)):
        pv = arms[nm_]['piv']
        meas[key] = dict(pivot=to_tex(boxes[key][0], pv), attach=to_tex(tbox, pv), size=boxes[key][1], pose_pivot=[round(float(pv[0]), 1), round(float(pv[1]), 1)])
    for key, nm_ in (('legl', 'L'), ('legr', 'R')):
        pv = legs[nm_]['piv']
        meas[key] = dict(pivot=to_tex(boxes[key][0], pv), attach=to_tex(tbox, pv), size=boxes[key][1], pose_pivot=[round(float(pv[0]), 1), round(float(pv[1]), 1)])
    if braid:
        meas['braid'] = dict(pivot=to_tex(bbox_b, bpiv), attach=to_tex(tbox, bpiv), size=bsmall.size)
    meas['torso_box'] = tbox
    meas['armf_box'] = boxes['armf'][0]
    meas.update(out)
    print(json.dumps(meas, ensure_ascii=False, indent=1, default=lambda o: o.tolist() if hasattr(o, 'tolist') else str(o)))

    if a.debug:
        os.makedirs(a.debug, exist_ok=True)
        # сборка в покое: ноги, руки под торсом → разность с pose
        bg = Image.new('RGBA', P.size, (255, 255, 255, 255))
        def paste_part(key, box):
            im = Image.open(os.path.join(a.out, f'{key}.png'))
            big = im.resize((round(im.width / S), round(im.height / S)), Image.LANCZOS)
            bg.alpha_composite(big, (box[0], box[1]))
        if braid:
            paste_part(pn('braid'), bbox_b)
        for key, bx in (('legl', boxes['legl'][0]), ('legr', boxes['legr'][0]),
                        ('armf', boxes['armf'][0]), ('armb', boxes['armb'][0])):
            paste_part({'armf': pn('armf'), 'armb': pn('armb'), 'legl': pn('legl'), 'legr': pn('legr')}[key], bx)
        paste_part(pn('torso'), tbox)
        bg.convert('RGB').save(os.path.join(a.debug, f'{a.hero}_assembled.png'))
        pose = Image.new('RGBA', P.size, (255, 255, 255, 255)); pose.alpha_composite(P)
        d = np.abs(np.asarray(bg.convert('RGB')).astype(int) - np.asarray(pose.convert('RGB')).astype(int)).max(axis=2)
        Image.fromarray(np.clip(d * 4, 0, 255).astype(np.uint8)).save(os.path.join(a.debug, f'{a.hero}_diff.png'))
        print('mean diff in char area', round(float(d[pa > 128].mean()), 2))
        # слои отдельно (для глаз): части на сером
        gray = Image.new('RGBA', P.size, (110, 110, 150, 255))
        for key, bx in (('legl', boxes['legl'][0]), ('legr', boxes['legr'][0]), ('armf', boxes['armf'][0]), ('armb', boxes['armb'][0])):
            im = Image.open(os.path.join(a.out, pn(key) + '.png'))
            big = im.resize((round(im.width / S), round(im.height / S)), Image.LANCZOS)
            gray.alpha_composite(big, (bx[0], bx[1]))
        gray.convert('RGB').save(os.path.join(a.debug, f'{a.hero}_parts.png'))


if __name__ == '__main__':
    main()
