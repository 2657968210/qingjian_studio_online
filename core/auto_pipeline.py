"""客户上传 1 张照片 -> 自动匹配色系 -> 拼图 + 两幕视频 + BGM。

用法：
    python auto_pipeline.py <照片路径> [输出目录]

流程：
    1. color_match 取色指纹 -> 5 色系之一
    2. 从该色系目录按角色取 6 张场景图（固定模板）
    3. 固定 v15 布局：三列规整、色卡居中 HEX、请柬大位置
    4. 第一幕拼图逐块出现；第二幕单图轮播 + 右上角色卡角标
    5. 混入 Soft Vow BGM（结尾淡出）
"""
import os
import sys
import subprocess
import time
from datetime import datetime

import numpy as np
from PIL import Image, ImageOps, ImageDraw, ImageFont
import imageio_ffmpeg

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from color_match import PALETTE, build_all_fingerprints, match, scene_paths

W, H = 1080, 1920
MARGIN, GAP = 16, 10        # 画布外边距 / 图与图之间的白缝（2026-12-09 按参考图收窄）
FPS = 30
# 素材根目录：优先用随包 _palette_assets（内网/线上），找不到才回退到开发机本地盘。
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _pack_src():
    for name in ("_palette_assets", "palette_assets"):
        p = os.path.join(_ROOT, name)
        if os.path.isdir(p):
            return p
    return ""


_PACK_SRC = _pack_src()
SRC_ROOT = os.environ.get("STUDIO_ASSET_ROOT", "") or _PACK_SRC or r"E:\推广素材\素材图\8"
INVITE = os.path.join(SRC_ROOT, "WPL0176-白纱珍珠.png")
_PACK_BGM = os.path.join(_PACK_SRC, "_bgm", "soft_vow.mp3")
BGM = _PACK_BGM if os.path.isfile(_PACK_BGM) else r"E:\360MoveData\Users\Admin\Desktop\BGM\Soft Vow.wav"
DEFAULT_OUT = r"E:\工作台Workbuddy\2026-12-07-16-42-30\自动出片"

# ---- 衬线字体解析（2026-12-10 修）----
# 原来写死 C:\Windows\Fonts\georgia.ttf：内网/线上是 Linux，该文件不存在时
# PIL 会退回内置点阵字体（固定约 11px，size 参数完全失效），色卡文字又小又糊。
# 现在按「随包字体 → 系统字体 → 可缩放兜底」逐级找。
_FONT_ENV = os.environ.get("STUDIO_SERIF_FONT", "")
_HERE_DIR = os.path.dirname(os.path.abspath(__file__))
_UP_DIR = os.path.dirname(_HERE_DIR)
_FONT_CANDIDATES = [
    _FONT_ENV,
    os.path.join(_HERE_DIR, "fonts", "Gelasio-Regular.ttf"),
    os.path.join(_HERE_DIR, "fonts", "Gelasio[wght].ttf"),
    os.path.join(_HERE_DIR, "fonts", "Gelasio-VariableFont_wght.ttf"),
    os.path.join(_UP_DIR, "fonts", "Gelasio-Regular.ttf"),
    os.path.join(_UP_DIR, "_palette_assets", "fonts", "Gelasio-Regular.ttf"),
    r"C:\Windows\Fonts\georgia.ttf",
    r"C:\Windows\Fonts\times.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
    "/usr/share/fonts/truetype/noto/NotoSerif-Regular.ttf",
    "/usr/share/fonts/opentype/noto/NotoSerif-Regular.ttf",
    "/usr/share/fonts/google-droid/DroidSerif-Regular.ttf",
    "/System/Library/Fonts/Supplemental/Times New Roman.ttf",
]


def _pick_font():
    for p in _FONT_CANDIDATES:
        if p and os.path.isfile(p):
            try:
                ImageFont.truetype(p, 24)
                return p
            except Exception:
                continue
    # 兜底：扫系统字体目录，挑名字像衬线的第一个能用的
    for d in ("/usr/share/fonts", "/usr/local/share/fonts", "/usr/share/X11/fonts"):
        if not os.path.isdir(d):
            continue
        for dp, _dn, fn in os.walk(d):
            for nm in fn:
                low = nm.lower()
                if not low.endswith((".ttf", ".otf")):
                    continue
                if not any(k in low for k in ("serif", "georgia", "times", "garamond")):
                    continue
                cand = os.path.join(dp, nm)
                try:
                    ImageFont.truetype(cand, 24)
                    return cand
                except Exception:
                    continue
    return None


SERIF = _pick_font()
_FONT_CACHE = {}


def font_status():
    """诊断用：报告当前进程实际解析到的衬线字体（排查 Linux 上字体没生效）。

    返回 serif 路径、文件是否真的存在、家族名、64px 下 "Burgundy" 的墨高。
    墨高 ≈ 45（Gelasio/Georgia）说明用的是真字体；个位数说明掉回点阵了。
    """
    st = {"serif": SERIF or "", "exists": bool(SERIF and os.path.isfile(SERIF))}
    try:
        import PIL
        st["pillow"] = getattr(PIL, "__version__", "")
    except Exception:
        pass
    try:
        f = font(64)
        if hasattr(f, "getname"):
            st["family"] = " ".join([x for x in f.getname() if x])
        bb = f.getbbox("Burgundy")
        st["ink64"] = (bb[3] - bb[1]) if bb else 0
    except Exception as e:
        st["error"] = "%s: %s" % (type(e).__name__, e)
    st["candidates"] = [p for p in _FONT_CANDIDATES if p]
    return st
WHITE = (255, 255, 255)
INTRO_STEP, INTRO_DUR, INTRO_HOLD = 0.40, 0.28, 1.00
SINGLE_DUR = 1.70

# 间距分两层：MARGIN 是画布四边留白（略宽），GAP 是图与图之间的缝（细）。
# 2026-12-09 客户拿参考图对齐：「间隔太大了」，参考图实测缝 ≈ 0.7% 画宽、
# 外边距 ≈ 1.4% —— 所以 1080 宽下取 GAP=10 / MARGIN=16，且块尺寸不含缝。


def _grid(W, H, rows, spec):
    """按 3 列栅格切块。rows=各行高度；spec={名字: (起列, 止列, 起行, 止行)}，止为开区间。

    块尺寸**不含** GAP：GAP 只存在于块与块之间，外边距单独用 MARGIN，所以拼图里
    真的能看到细白缝。2026-12-09 客户口径：「图片和图片之间要有空白间距」——
    更早的版本把 GAP 算进块宽/块高（块右/下各多一条 GAP 的图），相邻块直接贴着，
    整张图读成无缝马赛克；随后 24px 的缝又被嫌太宽，故收窄到 10px。
    """
    col_w = (W - 2 * MARGIN - 2 * GAP) // 3
    xs = [MARGIN + i * (col_w + GAP) for i in range(3)]
    xe = [x + col_w for x in xs]
    xs[-1] = W - MARGIN - col_w          # 右列贴住右边距，吃掉整除余数
    xe[-1] = W - MARGIN
    ys, ye = [], []
    y = MARGIN
    for r in rows:
        ys.append(y)
        ye.append(y + r)
        y += r + GAP
    return {k: (xs[c0], ys[r0], xe[c1 - 1], ye[r1 - 1])
            for k, (c0, c1, r0, r1) in spec.items()}


def _pack(ratio, W, H, blocks, intro, single):
    intro_full = (len(intro) - 1) * INTRO_STEP + INTRO_DUR + INTRO_HOLD
    return {"ratio": ratio, "W": W, "H": H, "blocks": blocks, "intro": intro,
            "single": single, "intro_full": intro_full,
            "video_dur": intro_full + len(single) * SINGLE_DUR}


def _layout_11_square():
    """1:1 方阵：上下两排**等高**（2026-12-09 三次口径「上下大小差不多」）。

    全部尺寸由 MARGIN/GAP 推出来（别再写死像素，间距一改就会错位）：
    行高 = (画布 - 2×外边距 - 缝) / 2 = 519；
    上排 请柬 694×519（两列 + 一条缝）+ 右侧蛋糕竖图 344×519；
    下排 色卡 / 场地 / 合影 三格等宽 342×519。

    历史（别退回去）：
    - 早先请柬吃满 694 方块、下排只剩 344 高 → 客户「上下大小差太多」；
    - 中间试过下排不等分（色卡吃余量、合影收窄到 248）来消掉白边，但下排整体还是矮。
    现在两排等高，三张 9:16 场景图放进 342×519（0.66）只需从底部切 ~15%，铺满无白边；
    请柬格变宽成 1.34，`cover` 居中切掉上下各 ~17%（卡片本身在正中，不受影响）。
    """
    W = H = 1080
    content = W - 2 * MARGIN
    col_w = (content - 2 * GAP) // 3           # 342
    S = 2 * col_w + GAP                       # 两列 + 一条缝 = 694
    row_h = (H - 2 * MARGIN - GAP) // 2        # 519：上下等高
    y2 = MARGIN + row_h + GAP
    blocks = {
        "invite":     (MARGIN, MARGIN, MARGIN + S, MARGIN + row_h),
        "cake":       (MARGIN + S + GAP, MARGIN, W - MARGIN, MARGIN + row_h),
        "card":       (MARGIN, y2, MARGIN + col_w, H - MARGIN),
        "greenhouse": (MARGIN + col_w + GAP, y2, MARGIN + 2 * col_w + GAP, H - MARGIN),
        "brides":     (W - MARGIN - col_w, y2, W - MARGIN, H - MARGIN),
    }
    return _pack("1:1", W, H, blocks,
                 ["card", "invite", "cake", "greenhouse", "brides"],
                 ["invite", "cake", "greenhouse", "brides"])


def _layout_11_portrait():
    """1:1 + 竖向产品图（或没有产品图兜底）：请柬竖跨两行，左列两格。"""
    W = H = 1080
    rows = [(H - 2 * MARGIN - GAP) // 2] * 2
    spec = {
        "cake":       (0, 1, 0, 1),
        "invite":     (1, 3, 0, 2),
        "card":       (0, 1, 1, 2),
        "greenhouse": (1, 2, 1, 2),
        "brides":     (2, 3, 1, 2),
    }
    return _pack("1:1", W, H, _grid(W, H, rows, spec),
                 ["card", "invite", "cake", "greenhouse", "brides"],
                 ["invite", "cake", "greenhouse", "brides"])


def _layout_916():
    W, H = 1080, 1920
    rows = [800, 455, None]                    # 第三行吃掉剩余高度
    rows[2] = H - 2 * MARGIN - 2 * GAP - rows[0] - rows[1]
    spec = {
        "cake":       (0, 1, 0, 1),
        "invite":     (1, 3, 0, 1),
        "greenhouse": (0, 1, 1, 2),
        "card":       (1, 2, 1, 2),
        "glass":      (2, 3, 1, 2),
        "sea":        (0, 1, 2, 3),
        "tulle":      (1, 2, 2, 3),
        "brides":     (2, 3, 2, 3),
    }
    return _pack("9:16", W, H, _grid(W, H, rows, spec),
                 ["card", "invite", "cake", "greenhouse", "glass", "sea", "tulle", "brides"],
                 ["invite", "cake", "greenhouse", "glass", "sea", "tulle", "brides"])


# 1:1 只有一种布局：上排请柬方块 + 竖图，下排三格。
# 旧的 _layout_11_portrait 让请柬跨两行、同时下排又占同一矩形，请柬下半截会被
# 后面的块覆盖（看起来像和场地图叠在一起），已停用。
LAYOUTS = {"9:16": _layout_916(), "1:1": _layout_11_square(),
           "1:1sq": _layout_11_square()}


def font(size):
    """按字号取衬线字体（带缓存）。

    SERIF 找不到时不能直接 `ImageFont.load_default()`——那是固定小号点阵字体，
    完全无视 size，色卡文字会缩成一个点（内网 Linux 上的实际故障）。
    优先 `load_default(size)`（Pillow ≥ 10.1 可缩放），旧版才退回点阵。
    """
    size = max(1, int(round(size)))
    f = _FONT_CACHE.get(size)
    if f is not None:
        return f
    f = None
    if SERIF:
        try:
            f = ImageFont.truetype(SERIF, size)
        except Exception:
            f = None
    if f is None:
        try:
            f = ImageFont.load_default(size)
        except Exception:
            f = ImageFont.load_default()
    _FONT_CACHE[size] = f
    return f


def center_text(draw, text, cx, cy, fnt, fill):
    bb = draw.textbbox((0, 0), text, font=fnt)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    draw.text((cx - tw / 2 - bb[0], cy - th / 2 - bb[1]), text, font=fnt, fill=fill)


def _ink_on(rgb):
    """色块上的字色：与白/黑各算一次对比度，取更高的一侧。

    酒红、紫梅这类深色块上用深灰字会糊成一团，浅色块（Aqua / Powder Blue）上
    用白字又发飘，所以按 WCAG 相对亮度自动选。
    """
    def lin(c):
        c = c / 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    y = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])
    return (26, 26, 26) if (y + 0.05) / 0.05 >= 1.05 / (y + 0.05) else (250, 250, 247)


def _fit_font(draw, text, max_w, start, floor=9):
    """字号从 start 往下收，直到整行放得下 max_w（色名长短不一，不裁字）。"""
    s = max(floor, int(start))
    while s > floor:
        f = font(s)
        bb = draw.textbbox((0, 0), text, font=f)
        if bb[2] - bb[0] <= max_w:
            return f
        s -= 2
    return font(floor)


def cover(im, size, centering=(0.5, 0.5)):
    return ImageOps.fit(im, size, method=Image.Resampling.LANCZOS, centering=centering)


# 请柬位（2 列宽 x ROW1 高）的宽高比：0.883。产品图统一摆成这个比例的画板，
# 这样拼图块与整屏单图都能复用同一套 cover/contain 逻辑。
PLATE_ASPECT = 954.0 / 1081.0


def _near_white_edges(im):
    """边框一圈像素里「近白」的比例，用来判断是不是白底产品图。"""
    a = np.asarray(im.resize((120, 120), Image.Resampling.BILINEAR)).astype(np.int16)
    edge = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    return float((edge.min(axis=1) > 236).mean())


def prepare_product(path, pad=0.055):
    """客户上传的产品图 -> (拼图块用图, 整屏单图用图, 模式)。

    两种形态：
      plate  白底产品图：裁掉多余白边，再居中放到白底画板上（保留整张产品，不裁切）；
      photo  带场景/背景的实拍：直接铺满，按 cover 裁切。
    """
    im = ImageOps.exif_transpose(Image.open(path).convert("RGB"))
    if max(im.size) > 1800:
        im.thumbnail((1800, 1800), Image.Resampling.LANCZOS)

    if _near_white_edges(im) > 0.80:
        # 白底产品图：先在缩略图上找非白内容的包围盒，按比例映射回原图
        small = im.resize((220, 220), Image.Resampling.BILINEAR)
        a = np.asarray(small).astype(np.int16)
        ys, xs = np.where(a.min(axis=2) < 238)
        if len(xs) > 40:
            sx, sy = im.width / 220.0, im.height / 220.0
            x0, x1 = int(xs.min() * sx), int(np.ceil((xs.max() + 1) * sx))
            y0, y1 = int(ys.min() * sy), int(np.ceil((ys.max() + 1) * sy))
            m = int(0.02 * max(im.size))
            im = im.crop((max(0, x0 - m), max(0, y0 - m),
                          min(im.width, x1 + m), min(im.height, y1 + m)))
        ph = 1400
        pw = int(round(ph * PLATE_ASPECT))
        plate = Image.new("RGB", (pw, ph), WHITE)
        iw, ih = int(pw * (1 - 2 * pad)), int(ph * (1 - 2 * pad))
        r = min(iw / im.width, ih / im.height)
        im2 = im.resize((max(1, int(im.width * r)), max(1, int(im.height * r))),
                        Image.Resampling.LANCZOS)
        plate.paste(im2, ((pw - im2.width) // 2, (ph - im2.height) // 2))
        return plate, im, "plate"
    return im, im, "photo"


def ease_out_cubic(p):
    p = max(0.0, min(1.0, p))
    return 1.0 - (1.0 - p) ** 3


def edge_color(im):
    """照片最外圈 2% 像素的中位色——用来铺底，接缝最不显眼。"""
    a = np.asarray(im).astype(np.int16)
    band = max(2, int(min(im.size) * 0.02))
    edge = np.concatenate([a[:band].reshape(-1, 3), a[-band:].reshape(-1, 3),
                           a[:, :band].reshape(-1, 3), a[:, -band:].reshape(-1, 3)])
    return tuple(int(v) for v in np.median(edge, axis=0))


def _content_centering(im):
    """裁切成满屏时用的「视觉中心」：取与边缘底色差异明显的像素包围盒中心。

    方图铺 9:16 要切掉四成高度，按 (0.5,0.5) 切常常偏；按内容包围盒居中，
    产品会稳稳落在画面中间。返回值是 ImageOps.fit 的 centering（0~1）。
    """
    small = im.resize((160, 160), Image.Resampling.BILINEAR)
    a = np.asarray(small).astype(np.int16)
    edge = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    base = np.median(edge, axis=0)
    mask = np.abs(a - base).max(axis=2) > 18
    ys, xs = np.where(mask)
    if len(xs) < 40:
        return (0.5, 0.5)
    cx = (xs.min() + xs.max()) / 2.0 / 160.0
    cy = (ys.min() + ys.max()) / 2.0 / 160.0
    return (min(0.85, max(0.15, cx)), min(0.85, max(0.15, cy)))


def _badge_anchor(base, badge, ratio):
    """给色卡角标挑一个「最空」的角，整条视频统一用它（轮播时才不会跳来跳去）。

    固定放右上会压到产品；四角硬编码也会在不同构图上踩内容，所以按区域平坦度选：
    灰度标准差小、纵向梯度低 = 干净留白。9:16 只考虑底部两角——顶部 15% 是平台
    标题、右侧是互动按钮列，上方两角在真机上都可能被遮。
    """
    W, H = base.size
    bw, bh = badge.size
    m = 24
    if ratio == "9:16":
        cands = [(m, H - bh - 210), (W - bw - m, H - bh - 210)]
    else:
        cands = [(m, m), (W - bw - m, m), (m, H - bh - m), (W - bw - m, H - bh - m)]
    g = np.asarray(base.convert("L"), dtype=np.float32)
    best, best_score = cands[0], None
    for x, y in cands:
        crop = g[y:y + bh, x:x + bw]
        if crop.size == 0:
            continue
        score = float(crop.std()) + 2.0 * float(np.abs(np.diff(crop, axis=0)).mean())
        if best_score is None or score < best_score:
            best, best_score = (x, y), score
    return best


def place_on_tint(im, size, rgb, pad=0.045):
    """把产品图摆进一块色系浅底上（不裁切、不改像素），四周围一圈淡色留白。

    请柬块用它：客户产品图多为米白桌面，若直接铺满，块边缘与画布白缝无对比，
    整块会读成「压在场景图上」。浅底来自所选色系（白化 86%），既能划出边界，
    又和色卡/场景同色系，不会跳。
    """
    tw, th = size
    tint = tuple(int(c * 0.20 + 255 * 0.80) for c in rgb)
    layer = Image.new("RGB", size, tint)
    r = min(tw / float(im.width), th / float(im.height)) * (1 - 2 * pad)
    im2 = im.resize((max(1, int(im.width * r)), max(1, int(im.height * r))),
                    Image.Resampling.LANCZOS)
    layer.paste(im2, ((tw - im2.width) // 2, (th - im2.height) // 2))
    return layer


def fit_block(im, size, pad=0.02, keep_thr=0.90):
    """铺满优先；若铺满会裁掉 >10%（产品/卡面文字会被切），改用「四周用照片自身边缘延展 + 不裁切居中」。

    不抠图、不模糊、不调色：产品像素原样；空出来的边用照片最外一行/列
    拉伸填上（不是纯色块），因此看不出接缝，也不会出现一条突兀的底色带。
    """
    tw, th = size
    s = max(tw / float(im.width), th / float(im.height))
    keep = min(tw / (im.width * s), th / (im.height * s))
    if keep >= keep_thr:
        return cover(im, size)
    r = min(tw / float(im.width), th / float(im.height)) * (1 - pad)
    im2 = im.resize((max(1, int(im.width * r)), max(1, int(im.height * r))),
                    Image.Resampling.LANCZOS)
    layer = _edge_extend(im2, size)
    layer.paste(im2, ((tw - im2.width) // 2, (th - im2.height) // 2))
    return layer


def _edge_extend(im, size):
    """把 im 的最外一圈像素向外拉伸，铺满 size 画布（照片背景的无缝延展）。"""
    tw, th = size
    iw, ih = im.size
    layer = Image.new("RGB", size, edge_color(im))
    ox, oy = (tw - iw) // 2, (th - ih) // 2
    if oy > 0:                                   # 上下两条：取最上/最下一行横向拉伸
        top = im.crop((0, 0, iw, 1)).resize((iw, oy), Image.Resampling.BILINEAR)
        bot = im.crop((0, ih - 1, iw, ih)).resize((iw, oy), Image.Resampling.BILINEAR)
        layer.paste(top, (ox, 0))
        layer.paste(bot, (ox, oy + ih))
    if ox > 0:                                   # 左右两条：取最左/最右一列纵向拉伸
        left = im.crop((0, 0, 1, ih)).resize((ox, ih), Image.Resampling.BILINEAR)
        right = im.crop((iw - 1, 0, iw, ih)).resize((ox, ih), Image.Resampling.BILINEAR)
        layer.paste(left, (0, oy))
        layer.paste(right, (ox + iw, oy))
        if oy > 0:                               # 四角
            layer.paste(edge_color(im), (0, 0))
            layer.paste(edge_color(im), (0, th - oy))
            layer.paste(edge_color(im), (tw - ox, 0))
            layer.paste(edge_color(im), (tw - ox, th - oy))
    return layer


def make_state(key, product=None, ratio="9:16"):
    """构建该色系的渲染状态：图片字典、色卡色值、输出路径。

    product：客户上传的产品图路径。给了就用它顶替固定请柬产品图
    （请柬位 + 整屏单图），否则退回 WPL0176 固定图（旧行为）。
    ratio：画幅，"9:16"（三行八块）或 "1:1"（两行五块，请柬竖跨两行）。
    """
    W, H = 0, 0
    info = PALETTE[key]
    rgb = info["rgb"]
    hexv = info["hex"]
    name = info["name"]
    scenes = scene_paths(key)
    # 素材没随包发出去时，不要让用户看到 "No such file or directory: E:\...\Burgundy-Cake.png"
    # 这种毫无线索的报错（2026-12-10 线上事故），直接说清是部署包缺素材。
    _miss = [p for p in scenes.values() if not os.path.isfile(p)]
    if _miss:
        raise RuntimeError(
            "素材图缺失：%s（当前素材根目录 %s 是否存在=%s）。"
            "部署包必须包含 _palette_assets 目录，或用环境变量 STUDIO_ASSET_ROOT 指定素材根目录。"
            % ("; ".join(_miss[:3]), SRC_ROOT, os.path.isdir(SRC_ROOT)))
    imgs = {r: Image.open(p).convert("RGB") for r, p in scenes.items()}
    if product and os.path.isfile(product):
        invite_img, invite_single, invite_mode = prepare_product(product)
    else:
        invite_img = Image.open(INVITE).convert("RGB")
        invite_single, invite_mode = invite_img, "fixed"

    # 画幅几何：1:1 一律走方阵（请柬占一个方块，竖图产品在其中居中留白），
    # 不再按产品比例切到「跨两行」布局——那套会让请柬块与下排图片重叠。
    lay_key = ratio if ratio in LAYOUTS else "9:16"
    lay = LAYOUTS[lay_key]
    W, H, BLOCKS = lay["W"], lay["H"], lay["blocks"]

    def render_card(size, scale=1.0):
        """纯色块：上行色名、下行色号，两行整体在块内上下左右居中。

        字号按**块宽**取比例（客户 2026-12-09 给了参考图，实测色名墨高 ≈ 0.175×块宽、
        色号 ≈ 0.14×块宽、行间 ≈ 0.064×块宽），比先前的 0.11 倍大了一档；
        `_fit_font` 仍按块宽兜底，长色名（Powder Blue）不会被裁字。
        """
        w, h = size
        im = Image.new("RGB", size, rgb)
        d = ImageDraw.Draw(im)
        cx = w // 2
        ink = _ink_on(rgb)
        max_w = w - 2 * max(8, int(w * 0.06))
        hex_txt = hexv if hexv.startswith("#") else "#" + hexv
        f_name = _fit_font(d, name, max_w, w * 0.176)
        f_hex = _fit_font(d, hex_txt, max_w, w * 0.140, floor=8)
        n_bb = d.textbbox((0, 0), name, font=f_name)
        h_bb = d.textbbox((0, 0), hex_txt, font=f_hex)
        n_h, h_h = n_bb[3] - n_bb[1], h_bb[3] - h_bb[1]
        line_gap = int(max(8, min(w, h) * 0.064))
        block_h = n_h + line_gap + h_h
        top = (h - block_h) // 2
        center_text(d, name, cx, top + n_h / 2, f_name, ink)
        center_text(d, hex_txt, cx, top + n_h + line_gap + h_h / 2, f_hex, ink)
        return im

    def invite_crop():
        # 固定产品图：裁剪区 954x1081，卡片中心 x=450/954
        if invite_mode == "fixed":
            return invite_img.crop((150, 86, 1104, 1167))
        return invite_img          # 客户产品图已是 0.883 比例的画板

    def build_block(k):
        x0, y0, x1, y1 = BLOCKS[k]
        size = (x1 - x0, y1 - y0)
        if k == "card":
            return render_card(size, 1.0)
        if k == "invite":
            src = invite_crop()
            # 客户口径：上传图要铺满这一格，别在四周留白边。
            # prepare_product 已按 0.883 画板比例做过处理（白底图会先裁掉多余白边），
            # 这里直接 cover 到格子尺寸即可，最多切掉几 % 的边，产品仍在画面内。
            return cover(src, size)
        if k == "brides":
            # 合影是 9:16 竖图：格子比它宽时（1:1 下排）铺满并保头（从底部裁），
            # 不再「完整居中 + 白底」——那会在右下角留两大条白，客户读成间隔过大。
            return cover(imgs[k], size, centering=(0.5, 0.0))
        return cover(imgs[k], size)

    blocks = {k: build_block(k) for k in BLOCKS}

    def render_badge(w=200):
        """单图角标：就是一块纯色卡，**不留白边**（客户口径 2026-12-09）。"""
        bh = int(round(w * 261 / 200.0))
        return render_card((w, bh), scale=w / 349.0)

    # 1:1 画幅小，色卡按比例缩到 190，免得太抢产品
    badge = render_badge(230 if lay["ratio"] == "9:16" else 190)

    def build_single(k):
        if k == "invite":
            if invite_mode == "fixed":
                return cover(invite_crop(), (W, H), centering=(450 / 954, 0.5))
            # 整屏单图：按所选画幅裁切铺满（客户口径：产品要够大、适配比例），
            # 裁切中心按内容包围盒走，产品不会偏出画面。
            return cover(invite_single, (W, H), centering=_content_centering(invite_single))
        return cover(imgs[k], (W, H))

    # 色卡角标：右上内缩，且比「贴角」再往左下让一点（客户口径 2026-12-09）
    raw_singles = {k: build_single(k) for k in lay["single"]}
    badge_pos = (W - badge.width - 96, 96)
    singles = {}
    for k, im in raw_singles.items():
        im = im.copy()
        im.paste(badge, badge_pos)
        singles[k] = im
    return {"blocks": blocks, "singles": singles, "info": info, "rgb": rgb,
            "name": name, "hex": hexv, "scenes": scenes, "invite_mode": invite_mode,
            "W": W, "H": H, "geom": BLOCKS, "ratio": lay["ratio"],
            "intro": lay["intro"], "single_order": lay["single"],
            "intro_full": lay["intro_full"], "video_dur": lay["video_dur"]}


def make_static(state, path):
    W, H, geom = state["W"], state["H"], state["geom"]
    canvas = Image.new("RGB", (W, H), WHITE)
    for k, box in geom.items():
        canvas.paste(state["blocks"][k], (box[0], box[1]))
    canvas.save(path, quality=95)


def frame_intro(state, t):
    W, H, geom = state["W"], state["H"], state["geom"]
    canvas = Image.new("RGB", (W, H), WHITE)
    for i, k in enumerate(state["intro"]):
        p = (t - i * INTRO_STEP) / INTRO_DUR
        if p <= 0:
            continue
        e = ease_out_cubic(p)
        block = state["blocks"][k].convert("RGBA")
        block.putalpha(block.getchannel("A").point(lambda a: int(a * e)))
        x0, y0, x1, y1 = geom[k]
        canvas.paste(block, (x0, y0 + int(18 * (1 - e))), block)
    return canvas


def render_silent(state, path):
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    W, H = state["W"], state["H"]
    # preset: veryfast 在 4 核机器上比 fast 快约 35%，crf 20 画质对社媒足够；
    # +faststart 让 moov 前置，浏览器边下边播（视频能出第一帧的关键）。
    cmd = [ffmpeg, "-y", "-f", "rawvideo", "-vcodec", "rawvideo",
           "-s", "%dx%d" % (W, H), "-pix_fmt", "rgb24", "-r", str(FPS),
           "-i", "-", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
           "-pix_fmt", "yuv420p", "-movflags", "+faststart", path]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE,
                            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    intro_full, order = state["intro_full"], state["single_order"]
    total = int(round(state["video_dur"] * FPS))
    t0 = time.time()
    try:
        for n in range(total):
            t = n / FPS
            if t < intro_full:
                frame = frame_intro(state, t)
            else:
                idx = min(len(order) - 1, int((t - intro_full) / SINGLE_DUR))
                frame = state["singles"][order[idx]]
            proc.stdin.write(frame.tobytes())
            if n % 120 == 0:
                print("  frame %d/%d (%.1fs)" % (n, total, t), flush=True)
    finally:
        if proc.stdin:
            proc.stdin.close()
        err = proc.stderr.read().decode("utf-8", "ignore") if proc.stderr else ""
        code = proc.wait()
    if code != 0:
        raise RuntimeError("ffmpeg failed code=%d\n%s" % (code, err[-3000:]))
    return total, time.time() - t0


def mix_bgm(silent, out, dur=None, bgm=None):
    """把配乐混进无声成片。bgm=None 用模板默认曲；传路径则用客户选的曲子。"""
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    src = bgm or BGM
    if dur is None:
        dur = LAYOUTS["9:16"]["video_dur"]
    fade_start = max(0, dur - 1.5)
    cmd = [ffmpeg, "-y", "-i", silent, "-i", src,
           "-filter_complex", "[1:a]atrim=0:%.2f,afade=t=out:st=%.2f:d=1.5[a]" % (dur, fade_start),
           "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
           "-movflags", "+faststart", "-shortest", out]
    p = subprocess.run(cmd, capture_output=True)
    if p.returncode != 0:
        raise RuntimeError("bgm mix failed:\n" + p.stderr.decode("utf-8", "ignore")[-2000:])


def run(photo, out_dir=None, ratio="9:16"):
    if not os.path.exists(photo):
        raise FileNotFoundError(photo)
    # 现行取色是「主体色相 vs 色卡色相」，不依赖场景图 Lab 指纹；
    # 旧版这里会 build_all_fingerprints()，在 1080p 素材上白烧 ~7 秒，已移除。
    key, conf, ds, ranked = match(photo, verbose=True)
    info = PALETTE[key]
    print(">> matched: %s (%s %s) conf=%.3f" % (key, info["name"], info["hex"], conf), flush=True)

    if out_dir is None:
        out_dir = DEFAULT_OUT
    base = os.path.splitext(os.path.basename(photo))[0]
    stamp = datetime.now().strftime("%m%d_%H%M")
    tag = "%s_%s_%s" % (base, key, stamp)
    os.makedirs(out_dir, exist_ok=True)
    static_path = os.path.join(out_dir, "拼图_%s.jpg" % tag)
    silent_path = os.path.join(out_dir, "_silent_%s.mp4" % tag)
    video_path = os.path.join(out_dir, "视频_%s_BGM.mp4" % tag)

    state = make_state(key, ratio=ratio)
    make_static(state, static_path)
    print(">> static:", static_path, flush=True)
    total, elapsed = render_silent(state, silent_path)
    print(">> silent video rendered: %d frames in %.1fs" % (total, elapsed), flush=True)
    mix_bgm(silent_path, video_path, state["video_dur"])
    os.remove(silent_path)
    print(">> final video:", video_path, flush=True)

    report = "\n".join([
        "photo: " + photo,
        "matched: %s (%s %s) conf=%.3f" % (key, info["name"], info["hex"], conf),
        "ranked: " + ", ".join("%s=%.4f" % (k, d) for k, d in ranked),
        "static: " + static_path,
        "video: " + video_path,
        "spec: %s %dx%d fps=%d frames=%d duration=%.2fs" % (
            state["ratio"], state["W"], state["H"], FPS, total, state["video_dur"]),
        "scenes: " + ", ".join("%s=%s" % (r, os.path.basename(p)) for r, p in state["scenes"].items()),
    ])
    report_path = os.path.join(out_dir, "报告_%s.txt" % tag)
    open(report_path, "w", encoding="utf-8").write(report)
    print(">> report:", report_path, flush=True)
    return {"key": key, "conf": conf, "static": static_path,
            "video": video_path, "report": report_path}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("usage: python auto_pipeline.py <photo> [output_dir]")
        sys.exit(1)
    run(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
