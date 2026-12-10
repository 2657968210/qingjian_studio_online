"""照片 -> 色系匹配（主体色相直方图法）。

2026-12-09 重写：旧「场景图 Lab 直方图指纹 + 卡方距离」只适用于
场景图之间同类互比（留一法 29/30），但客户上传的是单张请柬特写，
白/灰背景主导直方图 -> 全部误判成最浅的 Powder Blue。
新方法：排除白/灰背景，取有色主体的色相分布（chroma 加权直方图），
直接与 5 个色卡色相角比对。纯色块 5/5、真实特写 3/3 全对。
"""
import os
import numpy as np
from PIL import Image

# 素材根目录：优先用随包 _palette_assets（内网/线上），找不到才回退到开发机本地盘。
# 2026-12-10：这里曾经写死 E:\...，线上（Linux）一取场景图就 "No such file or directory"。
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _pack_src():
    """随包素材目录：优先 _palette_assets，其次不带下划线的 palette_assets。"""
    for name in ("_palette_assets", "palette_assets"):
        p = os.path.join(_ROOT, name)
        if os.path.isdir(p):
            return p
    return ""


_PACK_SRC = _pack_src()
_ENV_SRC = os.environ.get("STUDIO_ASSET_ROOT", "")
SRC = _ENV_SRC or (_PACK_SRC or r"E:\推广素材\素材图\8")


def asset_status():
    """诊断用：报告素材根目录是否真的存在（排查线上 "No such file or directory"）。"""
    imgs = 0
    for dp, _dn, fn in os.walk(SRC) if os.path.isdir(SRC) else []:
        imgs += len([f for f in fn if f.lower().endswith((".png", ".jpg", ".jpeg"))])
    sample = os.path.join(SRC, "Burgundy", "Burgundy-Cake.png")
    return {"root": SRC, "exists": os.path.isdir(SRC), "images": imgs,
            "sample": sample, "sample_exists": os.path.isfile(sample)}


# 色系 -> 显示信息 + 该色系的成套场景图（用于出片取图，不参与匹配）
PALETTE = {
    "Aqua-Splash": {
        "name": "Aqua", "rgb": (133, 206, 209), "hex": "#85CED1",
        "scenes": ["2027-Aqua-Splash.png", "2027-Aqua-Splash-Ceremony.png",
                   "2027-Aqua-餐区.png", "Aqua-Splash-Cake.png", "Aqua-Splash-Scene.png"],
    },
    "Burgundy": {
        "name": "Burgundy", "rgb": (123, 45, 58), "hex": "#7B2D3A",
        "scenes": ["2027-Burgundy.png", "2027-Burgundy-Ceremony.png",
                   "2027-Burgundy-Welcome.png", "2027-Burgundy-餐区.png",
                   "Burgundy-Cake.png", "Burgundy-Bride-Bridesmaids.png", "Burgundy-Scene.png"],
    },
    "Powder-Blue": {
        "name": "Powder Blue", "rgb": (168, 195, 214), "hex": "#A8C3D6",
        "scenes": ["2027-Powder-Blue.png", "2027-Powder-Blue-Ceremony.png",
                   "2027-Powder-Blue-Welcome.png", "Powder-Blue-Cake.png",
                   "Powder-Blue-Bride-Bridesmaids.png", "Powder-Blue-Scene.png"],
    },
    "Plum": {
        "name": "Plum", "rgb": (142, 69, 133), "hex": "#8E4585",
        "scenes": ["2027-Plum.png", "2027-Plum-Ceremony.png",
                   "2027-Plum-Welcome.png", "Plum-Cake.png",
                   "Plum-Bride-Bridesmaids.png", "Plum-Scene.png"],
    },
    "Moss-Green": {
        "name": "Moss Green", "rgb": (122, 139, 90), "hex": "#7A8B5A",
        "scenes": ["2027-Moss-Green.png", "2027-Moss-Green-Ceremony.png",
                   "2027-Moss-Green-Welcome.png", "Moss-Green-Cake.png",
                   "Moss-Green-Bride-Bridesmaids.png", "Moss-Green-Scene.png"],
    },
}

M = np.array([[0.4124564, 0.3575761, 0.1804375],
              [0.2126729, 0.7151522, 0.0721750],
              [0.0193339, 0.1191920, 0.9503041]])
HUE_BINS = 36          # 色相 360 度分 36 格
HUE_SIGMA = 2.2        # 色卡匹配高斯核宽度（格）


def _rgb_to_lab(a):
    """a: (N,3) float RGB 0-255 -> (N,3) Lab。"""
    c = a / 255.0
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    xyz = c @ M.T
    f = np.where(xyz > 216 / 24389, np.cbrt(xyz), (24389 / 27 * xyz + 16) / 116)
    return np.stack([116 * f[:, 1] - 16, 500 * (f[:, 0] - f[:, 1]),
                     200 * (f[:, 1] - f[:, 2])], axis=1)


def _hue_deg(a, b):
    return (np.degrees(np.arctan2(b, a)) + 360) % 360


_CARD_HUE = {}          # key -> 色卡色相角（度），按 PALETTE 动态构建


def _card_hues():
    if not _CARD_HUE:
        for k, v in PALETTE.items():
            lab = _rgb_to_lab(np.array([v["rgb"]], dtype=float))[0]
            _CARD_HUE[k] = float(_hue_deg(lab[1], lab[2]))
    return _CARD_HUE


def _subject_pixels(path):
    """取照片有色主体像素的 Lab；排除白/灰背景与近黑阴影。返回 (lab, coverage)。"""
    im = Image.open(path).convert("RGB")
    im.thumbnail((240, 240), Image.Resampling.LANCZOS)
    arr = np.asarray(im).reshape(-1, 3).astype(float)
    lab = _rgb_to_lab(arr)
    L, A, B = lab[:, 0], lab[:, 1], lab[:, 2]
    chroma = np.hypot(A, B)
    mask = (L < 94) & (L > 12) & (chroma > 12)
    if mask.sum() < 300:                       # 极浅色照片兜底
        mask = (L < 97) & (chroma > 6)
    coverage = float(mask.sum()) / max(len(L), 1)
    return lab[mask], coverage


def _hue_hist(lab):
    """有色像素的色相直方图，按其 chroma 加权，归一化到和为 1。"""
    chroma = np.hypot(lab[:, 1], lab[:, 2])
    deg = _hue_deg(lab[:, 1], lab[:, 2])
    idx = (deg / (360.0 / HUE_BINS)).astype(int) % HUE_BINS
    h = np.bincount(idx, weights=chroma, minlength=HUE_BINS).astype(float)
    return h / (h.sum() + 1e-9)


def _card_similarity(hist, card_bin):
    """色相直方图与某色卡角度的高斯核相似度，0-1。"""
    sim = 0.0
    for i in range(HUE_BINS):
        d = min(abs(i - card_bin), HUE_BINS - abs(i - card_bin))
        sim += hist[i] * np.exp(-(d ** 2) / (2 * HUE_SIGMA ** 2))
    return float(sim)


# --- 兼容旧接口：指纹函数保留，供 batch_verify 等脚本继续调用 ---
BINS = 6


def lab_hist(path, bins=BINS):
    im = Image.open(path).convert("RGB")
    im.thumbnail((160, 160), Image.Resampling.LANCZOS)
    lab = _rgb_to_lab(np.asarray(im).reshape(-1, 3).astype(float))
    idx = np.stack([
        np.clip((lab[:, 0] / 100 * bins).astype(int), 0, bins - 1),
        np.clip(((lab[:, 1] + 128) / 256 * bins).astype(int), 0, bins - 1),
        np.clip(((lab[:, 2] + 128) / 256 * bins).astype(int), 0, bins - 1),
    ], axis=1)
    flat = idx[:, 0] * bins * bins + idx[:, 1] * bins + idx[:, 2]
    h = np.bincount(flat, minlength=bins ** 3).astype(float)
    return h / h.sum()


_FP_CACHE = {}


def fingerprint(key, exclude=None):
    cache_key = (key, exclude)
    if cache_key in _FP_CACHE:
        return _FP_CACHE[cache_key]
    base = os.path.join(SRC, key)
    hs = [lab_hist(os.path.join(base, f))
          for f in PALETTE[key]["scenes"] if f != exclude]
    fp = np.mean(hs, axis=0)
    _FP_CACHE[cache_key] = fp
    return fp


def build_all_fingerprints():
    for k in PALETTE:
        fingerprint(k)


def chi_dist(a, b):
    return float(np.sqrt(((a - b) ** 2 / (a + b + 1e-6)).sum()))


def match(path, verbose=False):
    """返回 (色系key, 置信度0-1, 距离dict, 排序列表)。

    距离 = 1 - 色相相似度（越小越好）；置信度 = 最佳相似度 × 有色主体覆盖率，
    因此白/灰占比高的照片置信度会真实地偏低，而不是恒定的 0.2。
    """
    lab, coverage = _subject_pixels(path)
    if len(lab) < 50:                          # 几乎纯白/无有效色彩
        ds = {k: 1.0 for k in PALETTE}
        ranked = sorted(ds.items(), key=lambda x: x[1])
        return ranked[0][0], 0.05, ds, ranked

    hist = _hue_hist(lab)
    hues = _card_hues()
    ds = {}
    for k, card_deg in hues.items():
        card_bin = (card_deg / (360.0 / HUE_BINS)) % HUE_BINS
        ds[k] = 1.0 - _card_similarity(hist, card_bin)
    ranked = sorted(ds.items(), key=lambda x: x[1])
    best_sim = 1.0 - ranked[0][1]
    conf = float(np.clip(best_sim * min(1.0, coverage / 0.25), 0.0, 0.99))
    if verbose:
        print("match:", ranked[0][0], "conf=%.3f" % conf,
              "sim=%.3f" % best_sim, "coverage=%.2f" % coverage)
        for k, d in ranked:
            print("   %-12s dist=%.4f sim=%.3f" % (k, d, 1 - d))
    return ranked[0][0], conf, ds, ranked


def scene_paths(key):
    """按模板角色返回场景图绝对路径（cake/greenhouse/glass/sea/tulle/brides）。"""
    base = os.path.join(SRC, key)
    files = PALETTE[key]["scenes"]

    def pick(pred, fallback=None):
        hit = [f for f in files if pred(f)]
        return hit[0] if hit else fallback

    brides = pick(lambda f: "Bridesmaids" in f)
    if brides is None:
        return {k: os.path.join(base, v) for k, v in {
            "cake":        pick(lambda f: "Cake" in f),
            "greenhouse":  pick(lambda f: "2027-Aqua-Splash.png" == f),
            "glass":       pick(lambda f: "餐区" in f or "Welcome" in f),
            "sea":         pick(lambda f: "Ceremony" in f),
            "tulle":       pick(lambda f: "Scene" in f),
        }.items()} | {"brides": os.path.join(SRC, "Aqua-单图-伴娘.png")}

    role_map = {
        "cake":        pick(lambda f: "Cake" in f),
        "greenhouse":  pick(lambda f: f == "2027-%s.png" % key),
        "glass":       pick(lambda f: "Welcome" in f or "餐区" in f),
        "sea":         pick(lambda f: "Ceremony" in f),
        "tulle":       pick(lambda f: "Scene" in f),
        "brides":      brides,
    }
    return {k: os.path.join(base, v) for k, v in role_map.items()}


if __name__ == "__main__":
    import sys
    for p in sys.argv[1:]:
        print("==", p)
        match(p, verbose=True)
