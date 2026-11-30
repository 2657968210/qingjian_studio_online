# -*- coding: utf-8 -*-
"""主体分割抠图（silueta / u2netp + OpenCV DNN）。

2026-11-30 第 9 版：客户反馈「人物抠图不是很好」（多人合影边缘粗糙、
人缝带背景块）。三处升级：
  1) 模型升级：优先加载 silueta.onnx（u2net 蒸馏版，42MB，质量接近完整
     u2net；完整 u2net 176MB 会让发布包超 400MB 红线故不采用），加载失败
     回退 u2netp.onnx。两者输入/预处理完全一致，可无缝互换。
  2) _seed_mask 多人合影：不再只取最大连通块（会把第二个人丢掉），保留
     面积 ≥ 最大块 10% 的所有块；人像路径填洞上限从 40% 收紧到 6%
     ——伴娘裙之间的背景缝隙不再被当「洞」补回来。
  3) cutout 新增 person 参数：人像路径软边保留（第 10 版口径「人物保留
     全一点，只修剪边边」——阈值 0.10 + 轮廓带 0.12 + 膨胀 2px 兜底，
     不再腐蚀收边）。

依赖只有 opencv（cv2.dnn），不需要 onnxruntime / torch。
模型缺失、加载失败、推理异常一律返回 None，调用方回退 GrabCut。
"""
import os
import shutil
import tempfile
import threading
import traceback

import numpy as np
import cv2

_MEAN = np.array([0.485, 0.456, 0.406], np.float32) * 255.0
_STD = np.array([0.229, 0.224, 0.225], np.float32) * 255.0
_SIZE = 320

_NET = {"net": None, "state": "init"}      # init / ok / fail
_LOCK = threading.Lock()                   # cv2.dnn 的 setInput/forward 非线程安全
_HERE = os.path.dirname(os.path.abspath(__file__))
_MODEL_DIR = os.path.join(os.path.dirname(_HERE), "models")
# 优先 u2net 完整版 fp16（84MB，合影/多人场景质量远超 u2netp，实测掩膜与
# fp32 版差异 0.05%），加载失败回退 u2netp。
# 注意：silueta.onnx（量化图 cv2.dnn 读不了）与 modnet.onnx（人像特化，
# 合影只出碎片）都不适用，勿加入候选。
_MODEL_CANDIDATES = ("u2net_fp16.onnx", "u2netp.onnx")


def _load_net(path):
    # cv2.dnn 在 Windows 中文路径下会「Can't read ONNX file」，
    # 先用原路径，失败则复制到 ASCII 临时目录再读（部署环境是 Linux，不受影响）。
    # 临时文件名带模型名，避免不同模型互相覆盖。
    try:
        return cv2.dnn.readNet(path)
    except Exception:
        try:
            tmp = os.path.join(tempfile.gettempdir(),
                               "wbseg_" + os.path.basename(path))
            if not os.path.isfile(tmp) or os.path.getsize(tmp) != os.path.getsize(path):
                shutil.copyfile(path, tmp)
            return cv2.dnn.readNet(tmp)
        except Exception:
            return None


def net():
    """惰性加载模型；逐个候选尝试，失败只记一次状态，不抛异常。

    注意 silueta.onnx 是量化图（DynamicQuantizeLinear），cv2.dnn 读不了——
    所以这里必须「加载成功才算选中」，不能只看文件存在。
    """
    if _NET["state"] == "ok":
        return _NET["net"]
    if _NET["state"] == "fail":
        return None
    with _LOCK:
        if _NET["state"] == "ok":
            return _NET["net"]
        if _NET["state"] == "fail":
            return None
        _NET["state"] = "fail"
        try:
            for name in _MODEL_CANDIDATES:
                p = os.path.join(_MODEL_DIR, name)
                if not os.path.isfile(p):
                    continue
                n = _load_net(p)
                if n is not None:
                    _NET["net"] = n
                    _NET["state"] = "ok"
                    _NET["model"] = name
                    return n
            return None
        except Exception:
            return None


def available():
    return net() is not None


def _forward(n, bgr, size=None):
    h, w = bgr.shape[:2]
    size = int(size or _SIZE)
    inp = cv2.resize(bgr, (size, size), interpolation=cv2.INTER_AREA).astype(np.float32)
    inp = (inp - _MEAN) / _STD
    blob = cv2.dnn.blobFromImage(inp, 1.0, (size, size), (0, 0, 0),
                                 swapRB=True, crop=False)
    with _LOCK:                 # 同一 net 实例并发推理会串输入，必须串行
        n.setInput(blob)
        out = n.forward()
    m = out.reshape(out.shape[-2], out.shape[-1]).astype(np.float32)
    lo, hi = float(m.min()), float(m.max())
    m = (m - lo) / max(hi - lo, 1e-6)
    return cv2.resize(m, (w, h), interpolation=cv2.INTER_CUBIC)


def _segment_crop(bgr, box=None, pad=0.12):
    """按产品框裁剪后推理，返回 (alpha, (X0,Y0,X1,Y1))。"""
    n = net()
    if n is None or bgr is None:
        return None, None
    try:
        h, w = bgr.shape[:2]
        if box is not None and len(box) == 4:
            x0, y0, x1, y1 = [float(v) for v in box]
            gx, gy = (x1 - x0) * pad, (y1 - y0) * pad
            X0 = max(0, int((x0 - gx) * w)); X1 = min(w, int(np.ceil((x1 + gx) * w)))
            Y0 = max(0, int((y0 - gy) * h)); Y1 = min(h, int(np.ceil((y1 + gy) * h)))
            if X1 - X0 < 16 or Y1 - Y0 < 16:
                X0, Y0, X1, Y1 = 0, 0, w, h
        else:
            X0, Y0, X1, Y1 = 0, 0, w, h
        crop = bgr[Y0:Y1, X0:X1]
        m = _forward(n, crop)
        full = np.zeros((h, w), np.float32)
        full[Y0:Y1, X0:X1] = m
        return full, (X0, Y0, X1, Y1)
    except Exception:
        return None, None


def segment(bgr, box=None, pad=0.12):
    """返回与原图同尺寸的 alpha（float32 0..1）；失败返回 None。

    box 是视觉模型给的归一化产品框 [x0,y0,x1,y1]。给了就裁到框（外扩 pad）
    再推理，主体占比更大、背景更少，实测蛋糕图从「只抠出花」变成「完整三层
    蛋糕 + 花艺」。
    """
    a, _rect = _segment_crop(bgr, box=box, pad=pad)
    return a


def _clean(alpha, box=None):
    """低阈值取主连通块 → 填洞 → 得到实心基础掩膜。

    注意 u2netp 在大面积浅色主体（蛋糕侧面、纸卡内页）上的输出并不是
    均匀高置信：内部常出现 0.2~0.4 的低值区，直接按 0.45 阈值二值化会把
    主体打成蜂窝。所以用低阈值（0.22）取主体轮廓，再填洞补实内部；
    真正的软边只在轮廓带附近用原始 alpha 过渡。
    """
    h, w = alpha.shape
    m = (alpha > 0.22).astype(np.uint8)
    if m.sum() == 0:
        return None
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE,
                         cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
    if n <= 1:
        return None
    items = sorted([(st[i, cv2.CC_STAT_AREA], i) for i in range(1, n)], reverse=True)
    keep = {items[0][1]}
    bx0 = by0 = 0; bx1 = w; by1 = h
    if box is not None:
        bx0, by0, bx1, by1 = int(box[0] * w), int(box[1] * h), int(box[2] * w), int(box[3] * h)
    main = items[0][1]
    mx, my = st[main, cv2.CC_STAT_LEFT], st[main, cv2.CC_STAT_TOP]
    mw, mh = st[main, cv2.CC_STAT_WIDTH], st[main, cv2.CC_STAT_HEIGHT]
    for area, i in items[1:]:
        if area < items[0][0] * 0.10:
            continue
        x, y = st[i, cv2.CC_STAT_LEFT], st[i, cv2.CC_STAT_TOP]
        ww, hh = st[i, cv2.CC_STAT_WIDTH], st[i, cv2.CC_STAT_HEIGHT]
        near = (x <= mx + mw * 1.15 and x + ww >= mx - mw * 0.15 and
                y <= my + mh * 1.15 and y + hh >= my - mh * 0.15)
        inside = (x >= bx0 - 4 and y >= by0 - 4 and x + ww <= bx1 + 4 and y + hh <= by1 + 4)
        if near and inside:
            keep.add(i)
    out = np.isin(lab, list(keep)).astype(np.uint8)
    # 填洞（洞面积上限放到 40%——浅色主体内部大片低置信区都要补实）
    nh, hl = cv2.connectedComponents((out == 0).astype(np.uint8), 4)
    for i in range(1, nh):
        mm = hl == i
        if (mm[:2, :].any() or mm[-2:, :].any() or mm[:, :2].any() or mm[:, -2:].any()):
            continue
        if mm.sum() < h * w * 0.40:
            out[mm] = 1
    out = cv2.morphologyEx(out, cv2.MORPH_CLOSE,
                           cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    return out


def _touches_edge(mask, rect, shape):
    """掩膜是否贴住裁剪边界（=主体可能被框裁断）。"""
    h, w = shape[:2]
    X0, Y0, X1, Y1 = rect
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        return False
    return bool((xs.min() <= X0 + 2 and X0 > 0) or (ys.min() <= Y0 + 2 and Y0 > 0) or
                (xs.max() >= X1 - 3 and X1 < w) or (ys.max() >= Y1 - 3 and Y1 < h))


def _seed_mask(alpha, person=False):
    """低阈值取主体连通块 → 大核闭运算 → 填洞，得到实心主体掩膜。

    u2netp 在浅色主体内部常出 0.2~0.4 的低置信区，直接二值化会把蛋糕/纸卡
    打成蜂窝（客户截图里的「抠图不行」就是这个）。这里用 0.18 低阈值取轮廓，
    再用按图像尺寸缩放的核补实内部。

    2026-11-30 第 9 版（多人合影）：
      * 保留所有面积 ≥ 最大块 10% 的连通块——合影里被间隔开的伴娘、新郎
        不再被当作「杂块」丢掉（旧版只留最大块 = 一群人只抠一个）；
      * person=True 时填洞上限从 40% 收紧到 6%：人缝里露出的背景是「洞」
        但面积可观，40% 上限会把它们整块填回掩膜（客户截图里「人缝带背景」
        的根因）；6% 只补头发/花瓣间隙这类真实小洞。
    """
    h, w = alpha.shape
    # person 阈值 0.10（第 10 版客户口径「人物保留全一点」）：头纱/发丝/
    # 裙摆的 alpha 常在 0.05~0.15，0.18 会把整圈软边剪掉；0.10 保住全部
    # 轮廓，外圈残余背景毛边交给 _soft_alpha 的轮廓带口径处理。
    m = (alpha > (0.10 if person else 0.18)).astype(np.uint8)
    if m.sum() == 0:
        return None
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
    if n <= 1:
        return None
    areas = st[1:, cv2.CC_STAT_AREA]
    biggest = int(areas.max())
    keep = [1 + int(np.argmax(areas))]
    for idx, area in enumerate(areas):
        i = idx + 1
        if i == keep[0]:
            continue
        if area >= biggest * 0.10:          # ≥10% 视为独立主体（第二个人等）
            keep.append(i)
    m = np.isin(lab, keep).astype(np.uint8)
    k = max(9, int(min(h, w) * 0.025) | 1)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE,
                         cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    # 第 10 版：person 填洞上限 6%→12%。0.10 低阈值下手臂/身体间的缝隙
    # 会连通外部背景（不算「洞」）或形成较大的体内暗区，6% 时补不上
    # → 人物身上出「缺口」（客户口径「人物保留全一点」）；12% 只补人体
    # 内部/贴近人体的口袋，人缝里的大块背景仍然不会整块填回。
    hole_cap = 0.12 if person else 0.40
    nh, hl = cv2.connectedComponents((m == 0).astype(np.uint8), 4)
    for i in range(1, nh):
        mm = hl == i
        if (mm[:2, :].any() or mm[-2:, :].any() or mm[:, :2].any() or mm[:, -2:].any()):
            continue
        if mm.sum() < h * w * hole_cap:
            m[mm] = 1
    return cv2.morphologyEx(m, cv2.MORPH_CLOSE,
                            cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))


def cutout(bgr, box=None, stroke=0, person=False):
    """分割 + 修边，返回 (rgba, score)。失败返回 (None, 0.0)。

    stroke > 0 时在返回前加白描边（与 GrabCut 路径同一套描边口径）。

    产品路径（person=False）：多裁剪候选（pad 0.06 / 0.12 / 0.20）+
    「取最大的不贴边主体」：
      * 紧裁剪让主体占满画面，模型不会把旁边花艺/道具当成主体；
      * 但框偏紧时主体会被裁断（贴住裁剪边界），所以同时跑松裁剪；
      * 主体是画面里最大的显著物体，用「面积最大且不贴边」选，能稳定命中
        蛋糕/婚纱整体，而不是花瓣这类高对比子物体。

    人像/合影路径（person=True，2026-11-30 第 9 版）：
      * 不跑紧裁剪候选，直接**全图 512 推理一次**——u2net 完整版对合影的
        显著性分割很稳（实测 1927 年婚礼合影从「整块背景」变干净人群剪影），
        紧裁剪反而会把第二个人裁出画面；
      * _seed_mask 用多人口径（保留独立人物 + 填洞上限 6%：人缝背景不再
        被当「洞」补回，客户截图里「人缝带背景块」的根因就在这）；
      * 软边全保留（阈值 0.10 + 轮廓带 0.12），只把膨胀边界外的背景
        毛边裁掉——人物完整，仅修边（第 10 版客户口径）。
    """
    if person:
        n = net()
        if n is None or bgr is None:
            return None, 0.0
        try:
            a = _forward(n, bgr, size=512)
        except Exception:
            return None, 0.0
        binm = _seed_mask(a, person=True)
        if binm is None:
            return None, 0.0
        # ---- 第 10 版第二遍：放大主体区重推理 ----
        # 白纱/浅色人物在全图里 alpha 极弱（白上白盲区，实测新娘整块
        # alpha≈0 而草地反而 1.0），单次全图推理救不了。与产品路径同一
        # 思路：先按第一遍掩膜的联合框裁剪放大，再推一遍——弱人物在
        # 放大画面里占比变大，显著性模型就能拾起。两遍掩膜取并集。
        try:
            ys0, xs0 = np.where(binm > 0)
            gx0, gx1 = int(xs0.min()), int(xs0.max())
            gy0, gy1 = int(ys0.min()), int(ys0.max())
            px = max(8, int((gx1 - gx0) * 0.08))
            py = max(8, int((gy1 - gy0) * 0.08))
            X0, X1 = max(0, gx0 - px), min(bgr.shape[1], gx1 + px)
            Y0, Y1 = max(0, gy0 - py), min(bgr.shape[0], gy1 + py)
            zoomed = ((X1 - X0) < bgr.shape[1] * 0.97 or
                      (Y1 - Y0) < bgr.shape[0] * 0.97)
            if zoomed and (X1 - X0) >= 96 and (Y1 - Y0) >= 96:
                a2 = _forward(n, bgr[Y0:Y1, X0:X1], size=512)
                m2 = _seed_mask(a2, person=True)
                if m2 is not None:
                    cur = float((binm[Y0:Y1, X0:X1] > 0).mean())
                    new = float((m2 > 0).mean())
                    if new > cur * 0.9 and new < 0.92:
                        binm[Y0:Y1, X0:X1] = np.maximum(
                            binm[Y0:Y1, X0:X1], m2)
                        a[Y0:Y1, X0:X1] = np.maximum(a[Y0:Y1, X0:X1], a2)
        except Exception:
            traceback.print_exc()
        cov = float(binm.mean())
        if cov < 0.015 or cov > 0.92:
            return None, 0.0
        soft = _soft_alpha(a, binm, person=True)
        ys, xs = np.where(soft > 40)
        if len(ys) == 0:
            return None, 0.0
        rgba = np.dstack([bgr, soft])[max(0, ys.min() - 4):ys.max() + 5,
                                      max(0, xs.min() - 4):xs.max() + 5]
        if stroke:
            from core.moodboard_showcase import _with_stroke
            rgba = _with_stroke(rgba, stroke)
        return rgba, round(cov, 3)

    cands = []
    for pad in (0.06, 0.12, 0.20):
        a, rect = _segment_crop(bgr, box=box, pad=pad)
        if a is None:
            continue
        m = _seed_mask(a)
        if m is None:
            continue
        cov = float(m.mean())
        if cov < 0.015 or cov > 0.92:
            continue
        cands.append((_touches_edge(m, rect, bgr.shape), float(m.sum()), a, m, rect, cov))
    if not cands:
        return None, 0.0
    free = [c for c in cands if not c[0]]
    a, binm, rect, cov = max(free or cands, key=lambda c: c[1])[2:]
    soft = _soft_alpha(a, binm, person=False)
    ys, xs = np.where(soft > 40)
    if len(ys) == 0:
        return None, 0.0
    rgba = np.dstack([bgr, soft])[max(0, ys.min() - 4):ys.max() + 5,
                                  max(0, xs.min() - 4):xs.max() + 5]
    if stroke:
        from core.moodboard_showcase import _with_stroke
        rgba = _with_stroke(rgba, stroke)
    return rgba, round(cov, 3)


def _soft_alpha(a, binm, person=False):
    """由原始 alpha + 实心掩膜合成软边 alpha（uint8 0..255）。

    第 10 版客户口径「人物保留全一点，只修剪边边」：人像路径不再腐蚀收边
    （旧版 1px 腐蚀 + 0.30 轮廓带门槛会把发丝/头纱/裙摆削掉一圈），改为——
      * 轮廓带门槛降到 0.12：alpha ≥0.12 的软边像素全部保留；
      * 硬边界用 binm 膨胀 2px 兜底：软边最多向外多留 2px，超出部分
        （背景毛边）仍然裁掉——即「只修剪边边」。
    """
    if person:
        keep = cv2.dilate(binm, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)), 1)
        band = np.clip((cv2.GaussianBlur(a, (0, 0), 1.2) - 0.12) / 0.30, 0, 1)
        soft = np.maximum(band * 255.0, binm.astype(np.float32) * 250.0)
        soft = np.clip(soft, 0, 255).astype(np.uint8)
        soft[keep == 0] = 0
        soft = cv2.GaussianBlur(soft, (0, 0), 0.7)   # 平滑阶梯锯齿
        return soft
    # 软边：内部按掩膜补实，轮廓带用原始 alpha 做过渡
    band = np.clip((cv2.GaussianBlur(a, (0, 0), 1.0) - 0.30) / 0.35, 0, 1)
    soft = np.maximum(band * 255.0, binm.astype(np.float32) * 250.0)
    soft = np.clip(soft, 0, 255).astype(np.uint8)
    soft[binm == 0] = 0
    return soft
