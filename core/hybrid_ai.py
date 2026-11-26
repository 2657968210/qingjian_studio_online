# -*- coding: utf-8 -*-
"""Hybrid Camera-Motion template (智能混合运镜) backend pipeline.

遵循本工作台「每个 pipeline 独立 core 模块」的约定（four_grid / zoom_punch /
bw_reveal ...），不改动任何其它管线。

编排（逐图视觉判定 + 混合渲染 + 变长分配，总时长 <= 30s）：
  1) 逐张用视觉大模型判定：是否含文字/logo、主体类型、是否适合 AI 空间运动。
     - 视觉不可用（无 key / 调用失败）→ 回退本地保守策略：全部走 CM 几何运镜。
  2) 分流：含文字/人脸/不适合 → 本地确定性运镜(cammove, CM 镜头库)；
           无字 + 适合空间运动 → AI 图生视频(videoapi / Seedance)。
  3) AI 段数量硬上限 3 张图片（ai_count / force_ai 均受限），其余图全走本地运镜。
  4) 时长：按权重变长分配，AI 段 3-4s（原生 5s），总长硬上限 30s。
  5) 拼接：compose.concat_segments 硬切拼接，可选 BGM。

AI 段失败有优雅降级：任一 AI 段失败自动回退 CM 运镜，成片照出，
result.ai_degraded 如实标注，绝不整片失败。

入口：render_hybrid_ai(srcs, out, cfg, vision_cfg, ...)
返回：{"file", "secs", "shots", "ai_count", "code_count",
       "ai_degraded", "ratio", "warnings", "decisions"}
"""
import os
import math
import time
import uuid
import json
import re
import traceback

import cv2
import numpy as np

from . import cammove, compose

# ---------------- 时长约束 ----------------
TOTAL_MAX_SEC = 30.0
AI_NATIVE_SEC = 5.0
# 2026-11-23 用户反馈「AI 段太长」→ 3-4s（Seedance 按整秒出片，实际 3/4s）。
AI_MIN_SEC, AI_MAX_SEC = 3.0, 4.0
# 2026-11-23 用户约束：AI 视频镜头最多使用 3 张图片，其余图一律走本地 CM 运镜。
# 这是硬上限，ai_count 入参和 force_ai 强制列表都不得超过它。
AI_MAX_PHOTOS = 3
CODE_MIN_SEC, CODE_MAX_SEC = 2.0, 6.0
CODE_HARD_MAX = 10.0
XFADE = 0.0

# ---------------- CM 镜头多样化编排（2026-11-23）----------------
# 用户反馈「运镜都太一样」：原逻辑只用 cm01/02/03/04 且无去重。
# 这里为每张图分配互不重复的 CM 镜头，扫向借 CM 库的 SWEEP_DIR 去重；
# 有文字/人脸的图只用稳定性极高的推/拉/微距/定格（避免扫镜拖影坏字）。
# 无字场景图在扫镜池 + 微距 + 手持 + 定格间轮换，相邻镜不重样。
# 刻意不含 cm09(弧线)/cm18(旋转)：用户明确反感翻滚/旋转类运镜。
# 2026-11-23 修正「有一张图静止」：cm16=Static hold 完全定格、cm10=Locked 微推，
# 都会让整段看起来静止。从所有池子移除，改用有真实位移的稳定镜（cm04/05/07/08/14/17）。
# 2026-11-23 根因修复「基础运镜全是静止」：9:16 画布高度 == 视口高度，
# 且竖图（本模板最常见）缩放后宽度≈视口宽 → cm02/cm12 这类**纯横向扫**在
# 竖图上的可用横向行程实测为 0.0px（pan_bounds 退化为零区间），整段只剩
# 几个像素的呼吸抖动 = 看起来完全静止。旧逻辑「有文字→cm02」正好把请柬/
# 席位卡/桌卡（都有文字）全打到静止镜上，这是线上 5/7 段静止的直接原因。
# 处理：纯横向镜只留给横向画幅（wide）的照片；竖图用斜扫/竖扫/推拉，这些
# 镜头自带 zoom 余量，横向/纵向行程都非零。
CM_SAFE_TEXTUAL = ["cm04", "cm05", "cm08", "cm17", "cm07", "cm14"]   # 有字/人脸：稳且有位移
CM_SWEEP = ["cm01", "cm03", "cm06", "cm11", "cm13"]                   # 无字：斜扫/竖扫（任意画幅都有行程）
CM_SWEEP_WIDE = ["cm02", "cm12"]                                      # 纯横向扫：仅横向画幅可用
CM_SCENE_EXTRA = ["cm14", "cm07", "cm15", "cm05", "cm08", "cm17"]     # 无字：建立/微距/手持/推入

# 静止判定：CM 段相邻帧灰度差中位数低于此值视为「几乎不动」（实测 cm02 在竖图
# 上只有 3~5 的呼吸抖动，正常斜扫/竖扫/推镜为 12~38）。
CM_MOTION_MIN = 5.0
# 一旦判定不动，依次换这些镜头重渲（都有确定性的真实位移），最后走 ffmpeg 兜底。
CM_MOTION_RETRY = ("cm03", "cm01")


def _assign_layouts(decisions, local, ai_set, n):
    """给每张图分配一个 CM 镜头（含 AI 段的降级镜头），保证多样化 + 扫向去重。
    返回长度 n 的 layout 列表。复杂图优先拿安全镜，扫镜方向全片不重复。"""
    from .cammove import SWEEP_DIR
    used_sweeps = set()
    used = set()
    layouts = [None] * n

    def pick(pool, avoid_repeat=True):
        # 优先挑没用过的镜头；扫镜还要扫向没用过
        for lay in pool:
            if avoid_repeat and lay in used:
                continue
            sd = SWEEP_DIR.get(lay)
            if sd and sd in used_sweeps:
                continue
            used.add(lay)
            if sd:
                used_sweeps.add(sd)
            return lay
        # 池子耗尽：放宽「镜头不重复」，但仍避扫向重复
        for lay in pool:
            sd = SWEEP_DIR.get(lay)
            if sd and sd in used_sweeps:
                continue
            if sd:
                used_sweeps.add(sd)
            return lay
        return pool[0]

    # 先给有文字/人脸的图锁安全镜（这些最怕扫镜坏字）
    for i in range(n):
        d = decisions[i] if i < len(decisions) else None
        textual = bool(d and (d.get("has_text") or d.get("has_face")))
        if textual and i not in ai_set:
            layouts[i] = pick(CM_SAFE_TEXTUAL)

    # 剩下的图（无字场景 + AI 段降级镜 + 视觉不可用时的全部图）在场景池轮换。
    # 第一张优先建立镜 cm14（全景建立），随后扫镜/微距/手持交替。
    # 纯横向扫（cm02/cm12）只给横向画幅的照片 —— 竖图上它们的横向行程为 0（会静止）。
    scene_pool = ["cm14"] + CM_SWEEP + CM_SCENE_EXTRA
    first_done = False
    for i in range(n):
        if layouts[i] is not None:
            continue
        if not first_done:
            layouts[i] = pick(["cm14"])
            first_done = True
        else:
            pool = scene_pool + (CM_SWEEP_WIDE if (local[i] or {}).get("wide") else [])
            layouts[i] = pick(pool)

    # 兜底：任何未填的（理论上不会）给个安全镜
    for i in range(n):
        if layouts[i] is None:
            layouts[i] = "cm04"
    return layouts

# ---------------- 判定 ----------------
SHARP_THRESHOLD = 60.0
AI_RATIO_CAP = 0.5
VISION_PROMPT = (
    "You are a photo-to-video director. Look at this wedding photo and decide whether "
    "an AI image-to-video model can safely apply a slow 3D camera move (dolly / orbit / "
    "pan) WITHOUT corrupting important content. AI video models distort text, logos, "
    "faces and fine printed patterns. Reply with ONLY a JSON object, no markdown:\n"
    '{"has_text": true/false, "has_face": true/false, "ai_safe": true/false, '
    '"subject": "short label", "reason": "one short sentence"}\n'
    "Rules: ai_safe=false if the image contains ANY legible text, words, numbers, logo, "
    "invitation card wording, menu, signage, or a clear human face; also false for flat "
    "graphic designs. ai_safe=true only for text-free scene/decor/flower/venue/detail "
    "shots where a gentle camera move is safe."
)


# ---------------- 工具 ----------------
def _imread(path):
    data = np.fromfile(path, dtype=np.uint8)
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("cannot read image: %s" % path)
    return img


def _norm_ratio(ratio):
    return ratio if ratio in cammove.RATIOS else cammove.DEFAULT_RATIO


def _median_framediff(path):
    """抽样相邻帧灰度差的中位数（运动量代理）。读取失败返回 -1。"""
    try:
        cap = cv2.VideoCapture(path)
        if not cap.isOpened():
            return -1.0
        fps = cap.get(cv2.CAP_PROP_FPS) or 24
        n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if n < 4:
            cap.release()
            return 0.0
        step = max(1, int(round(fps * 0.4)))  # 每 0.4s 抽一帧
        diffs, prev, idx = [], None, 0
        while idx < n:
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, fr = cap.read()
            if not ok:
                break
            g = cv2.resize(cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY), (160, 284))
            if prev is not None:
                diffs.append(float(cv2.absdiff(g, prev).mean()))
            prev = g
            idx += step
        cap.release()
        if len(diffs) < 2:
            return -1.0
        return float(np.median(diffs))
    except Exception:
        return -1.0


def _is_still_video(path, still_framediff=1.0):
    """检测视频是否「完全静止」（AI 段偶发抽帧成静态图的兜底）。
    只用相邻帧灰度差的中位数判据：实测静止片 framediff≈0.002、正常慢推
    AI 段≈17、CM 运镜段≈5.4，故阈值 1.0 有 5 倍余量，既拦得住卡住的静态图
    又绝不误伤正常片。（弃用 phaseCorrelate：无纹理画面会返回虚假大位移。）
    读取失败一律返回 False（不误杀）。"""
    md = _median_framediff(path)
    if md < 0:
        return False
    return md < still_framediff


def _render_guaranteed_motion(src, out, secs, ratio):
    """最后一道保险：直接对「画布图」做匀速推近（ffmpeg zoompan），保证一定有位移。
    仅在 CM 镜头全部重试后仍判定静止（极端构图）时使用；正常路径不会走到。"""
    import subprocess
    import imageio_ffmpeg
    cv = cammove.build_canvas(src, ratio)
    tmp_img = out + ".canvas.jpg"
    cv2.imencode(".jpg", cv2.cvtColor(cv.img, cv2.COLOR_RGB2BGR),
                 [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tofile(tmp_img)
    n = max(2, int(round(float(secs) * 30)))
    # z: 1.02 → 约 1.16 的中心缓推：肉眼可见、匀速、无旋转/无抖动
    vf = ("zoompan=z='1.02+0.14*on/%d':x='iw/2-(iw/zoom/2)':"
          "y='ih/2-(ih/zoom/2)':d=1:s=%dx%d:fps=30,format=yuv420p"
          % (n - 1, cv.vw, cv.vh))
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-framerate", "30", "-loop", "1",
           "-i", tmp_img, "-t", "%.3f" % float(secs), "-vf", vf,
           "-c:v", "libx264", "-crf", "18", "-preset", "medium",
           "-pix_fmt", "yuv420p", out]
    subprocess.run(cmd, capture_output=True)
    try:
        os.remove(tmp_img)
    except BaseException:
        pass


def _render_code_segment(src, seg, lay, secs, ratio, idx, warnings):
    """渲染一段本地 CM 运镜，并**保证画面真的在动**。
    2026-11-23 实测：9:16 画布上竖图的 cm02 横向行程为 0.0px（pan_bounds 退化），
    渲染出来近乎静止 —— 线上「基础运镜全静止」就是这个。这里对每段做完运动量
    检测，不动就换有确定行程的镜头重渲，最后用 ffmpeg 匀速推镜兜底。
    返回 (实际使用的 layout, 运动量)。"""
    tried = []
    chain = [lay] + [x for x in CM_MOTION_RETRY if x != lay]
    for k, l in enumerate(chain):
        try:
            cammove.render_cameramove(src, seg, layout=l, secs=secs, ratio=ratio)
        except BaseException:
            traceback.print_exc()
            continue
        md = _median_framediff(seg)
        tried.append((l, round(md, 2)))
        if md < 0 or md >= CM_MOTION_MIN:   # 读取失败不误杀
            if k:
                warnings.append("photo %d：%s 几乎静止(motion=%.1f) → 改用 %s(motion=%.1f)"
                                % (idx + 1, lay, tried[0][1], l, md))
            return l, md
    _render_guaranteed_motion(src, seg, secs, ratio)
    md = _median_framediff(seg)
    warnings.append("photo %d：CM 镜头均过弱(%s) → 已用兜底推镜保证位移(motion=%.1f)"
                    % (idx + 1, tried, md))
    return "push_fallback", md


def _local_features(path):
    """本地特征（零成本）：锐度/明暗，用于兜底与权重。"""
    img = _imread(path)
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    sharp = float(cv2.Laplacian(g, cv2.CV_64F).var())
    h, w = img.shape[:2]
    m = float(g.mean())
    return {"sharp": sharp, "w": w, "h": h, "bright": m,
            "wide": w > h * 1.15, "portrait": h > w * 1.4}


def _vision_decide(path, vision_cfg):
    """视觉大模型判定 → dict；失败返回 None 让调用方回退本地策略。"""
    try:
        from .showcase import chat_vision, PLANNER_MODELS
        cfg = dict(vision_cfg or {})
        if not (cfg.get("api_key") or "").strip():
            return None
        txt, _usage, _el = chat_vision(
            cfg, VISION_PROMPT,
            "Judge this photo for camera-move safety.",
            path, model=PLANNER_MODELS.get("fast") or PLANNER_MODELS.get("default"),
            max_tokens=200, timeout=60)
        mm = re.search(r"\{[\s\S]*?\}", txt or "")
        if not mm:
            return None
        d = json.loads(mm.group(0))
        return {"has_text": bool(d.get("has_text")),
                "has_face": bool(d.get("has_face")),
                "ai_safe": bool(d.get("ai_safe")),
                "subject": str(d.get("subject") or "")[:40],
                "reason": str(d.get("reason") or "")[:80]}
    except Exception as e:
        traceback.print_exc()
        return None


def _choose_ai_indices(decisions, local, ai_count, cap=AI_RATIO_CAP, hard_max=AI_MAX_PHOTOS):
    """只选视觉判定 ai_safe 且锐度达标的图；不超过占比/张数硬上限，至少留 1 张给本地。"""
    n = len(decisions)
    limit = min(ai_count, hard_max, int(n * cap), n - 1)
    if limit <= 0:
        return []
    cand = []
    for i, d in enumerate(decisions):
        if not d or not d.get("ai_safe"):
            continue
        if d.get("has_text") or d.get("has_face"):
            continue
        if local[i]["sharp"] < SHARP_THRESHOLD:
            continue
        cand.append((local[i]["sharp"], i))  # 越清晰越优先
    cand.sort(reverse=True)
    return [i for _, i in cand[:limit]]


def _step_plan(local, ai_indices, total, fps, warnings):
    """变长分配：AI 段 3-5s，其余按权重给本地运镜，总和 = total。"""
    n = len(local)
    ai_set = set(ai_indices)
    weights = []
    for i, a in enumerate(local):
        w = 1.0 + min(a["sharp"] / 1000.0, 0.4)
        if i in (0, n - 1):
            w += 0.35
        weights.append(w)
    target = total + (n - 1) * XFADE
    lo = [AI_MIN_SEC if i in ai_set else CODE_MIN_SEC for i in range(n)]
    hi = [AI_MAX_SEC if i in ai_set else CODE_MAX_SEC for i in range(n)]
    durs, w = _clamped_proportional(weights, lo, hi, target)
    warnings.extend(w)
    if sum(durs) < target - 1e-6:
        hard = [AI_MAX_SEC if i in ai_set else CODE_HARD_MAX for i in range(n)]
        d2, w2 = _clamped_proportional(weights, lo, hard, target)
        if sum(d2) > sum(durs) + 1e-6:
            durs = d2
            warnings = [x for x in w2 if "上限合计" not in x]
            warnings.append("图片偏少，部分本地镜头放宽到长缓推撑满时长")
    grid = 1.0 / fps
    durs = [min(hi[i], max(lo[i], round(d / grid) * grid)) for i, d in enumerate(durs)]
    diff = target - sum(durs)
    order = sorted(range(n), key=lambda i: hi[i] - durs[i] if diff > 0 else durs[i] - lo[i],
                   reverse=True)
    steps = int(round(abs(diff) / grid))
    for i in order:
        if steps <= 0:
            break
        if diff > 0 and durs[i] + grid <= hi[i] + 1e-9:
            durs[i] += grid; steps -= 1
        elif diff < 0 and durs[i] - grid >= lo[i] - 1e-9:
            durs[i] -= grid; steps -= 1
    if steps > 0:
        warnings.append("受单镜头上下限约束，%0.2fs 预算未能完全吸收" % (steps * grid))
    # cammove / Seedance 都以整秒渲染 → 时长取整到整秒，并把差额补给余量最大的镜头，
    # 保证 Σ 精确 = total（避免小数秒在渲染端被吞掉导致成片短 0.2-0.5s）。
    secs = [int(round(d)) for d in durs]
    diff = int(round(target)) - sum(secs)
    order = sorted(range(n), key=lambda i: hi[i] - secs[i] if diff > 0 else secs[i] - lo[i],
                   reverse=True)
    k = 0
    while diff != 0 and k < n * 20:
        i = order[k % n]
        step = 1 if diff > 0 else -1
        if lo[i] - 1e-9 <= secs[i] + step <= hi[i] + 1e-9:
            secs[i] += step
            diff -= step
        k += 1
    return [float(s) for s in secs]


def _clamped_proportional(weights, lo, hi, target):
    n = len(weights)
    out = [0.0] * n
    fixed = [False] * n
    remaining = float(target)
    warnings = []
    if sum(lo) > target + 1e-6:
        warnings.append("镜头下限合计 %.1fs 超过目标，按最短排布" % sum(lo))
        return list(lo), warnings
    if sum(hi) < target - 1e-6:
        warnings.append("镜头上限合计 %.1fs 不足目标 %.1fs" % (sum(hi), target))
    for _ in range(n + 2):
        free = [i for i in range(n) if not fixed[i]]
        if not free:
            break
        wsum = sum(weights[i] for i in free)
        changed = False
        for i in free:
            d = remaining * (weights[i] / wsum) if wsum > 0 else remaining / len(free)
            if d < lo[i] - 1e-9:
                out[i] = lo[i]; fixed[i] = True; changed = True
            elif d > hi[i] + 1e-9:
                out[i] = hi[i]; fixed[i] = True; changed = True
        if not changed:
            for i in free:
                out[i] = remaining * (weights[i] / wsum) if wsum > 0 else remaining / len(free)
            break
        remaining = target - sum(out[i] for i in range(n) if fixed[i])
    return out, warnings


# ---------------- 主渲染 ----------------
def render_hybrid_ai(srcs, out, cfg, vision_cfg=None, out_dir=None, ai_count=2,
                     total_secs=TOTAL_MAX_SEC, ratio="9:16", fps=30, progress=None,
                     watermark=False, generate_audio=False, no_ai=False,
                     force_ai=None):
    """srcs: 图片绝对路径；cfg: CONFIG['video_api']；vision_cfg: CONFIG['storyboard_api']。
    no_ai: 全走本地(零成本)。force_ai: 用户覆盖，list of 0-based indices 强制走 AI。
    """
    progress = progress or (lambda d, t, m="": None)
    ratio = _norm_ratio(ratio)
    total = min(float(total_secs or TOTAL_MAX_SEC), TOTAL_MAX_SEC)
    n = len(srcs)
    if n < 2:
        raise ValueError("Hybrid template needs at least 2 photos")
    out_dir = out_dir or os.path.dirname(out)
    os.makedirs(out_dir, exist_ok=True)

    progress(2, 100, "Analyzing %d photos..." % n)
    local = [_local_features(p) for p in srcs]

    decisions = [None] * n
    if not no_ai:
        for i, p in enumerate(srcs):
            decisions[i] = _vision_decide(p, vision_cfg)
            progress(2 + int(10 * (i + 1) / n), 100,
                     "Reading photo %d/%d..." % (i + 1, n))

    ai_idx = _choose_ai_indices(decisions, local, ai_count) if not no_ai else []
    if force_ai:
        forced = [int(i) for i in force_ai if 0 <= int(i) < n]
        ai_idx = sorted(set(ai_idx) | set(forced))
        # 硬上限：即使强制列表也最多 AI_MAX_PHOTOS 张图走 AI。
        if len(ai_idx) > AI_MAX_PHOTOS:
            ai_idx = ai_idx[:AI_MAX_PHOTOS]
            warnings_early = "强制 AI 列表超过 %d 张，已截断取前 %d 张" % (
                AI_MAX_PHOTOS, AI_MAX_PHOTOS)
        else:
            warnings_early = None
    else:
        warnings_early = None

    ai_set = set(ai_idx)
    warnings = []
    if warnings_early:
        warnings.append(warnings_early)
    decision_log = []
    for i in range(n):
        d = decisions[i]
        decision_log.append({"photo": i + 1,
                             "engine": "ai" if i in ai_set else "code",
                             "subject": (d or {}).get("subject", ""),
                             "reason": (d or {}).get("reason", ""),
                             "vision": bool(d)})
    if not ai_idx and not no_ai:
        warnings.append("没有图片被判定为适合 AI，全部走本地运镜（零 AI 成本）")

    durs = _step_plan(local, ai_idx, total, fps, warnings)

    # 2026-11-23：为每张图分配互不重复的 CM 镜头（AI 段用其降级镜头），
    # 有文字图锁安全镜、无字图多向轮换、扫向全片去重。
    layouts = _assign_layouts(decisions, local, ai_set, n)
    warnings.append("运镜编排: " + ", ".join("#%d=%s" % (i + 1, layouts[i]) for i in range(n)))

    shots, segments = [], []
    ai_degraded = 0
    for i, (src, dur) in enumerate(zip(srcs, durs)):
        tag = "ai" if i in ai_set else "code"
        seg = os.path.join(out_dir, "seg_%02d_%s_%s.mp4" %
                           (i + 1, tag, uuid.uuid4().hex[:5]))
        if tag == "ai":
            progress(int(12 + 68 * i / n), 100,
                     "AI camera move on photo %d/%d (Seedance, ~%ss)..." %
                     (i + 1, n, round(dur)))
            try:
                from . import videoapi
                if not videoapi.is_ready(cfg):
                    raise RuntimeError("Video API key not configured")
                # 2026-11-23 修正「有一张图静止」：原 prompt "a few percent of scene
                # depth" 推近幅度过小（实测宴会厅段 5s 仅约 1% 视深位移），人眼看作静止。
                # 提高为「moderate, clearly visible」推近，但仍要求匀速/无旋转/无抖动，
                # 兼顾用户此前「AI 段不要抖」的红线。
                prompt = (
                    "Use the input image as the only visual reference. Keep every "
                    "object's color, shape, position, material and lighting exactly "
                    "unchanged; do not add or remove anything, do not alter any text. "
                    "Apply one moderate, clearly visible but smooth and steady forward "
                    "camera push (dolly in gently toward the main subject — enough that "
                    "the motion is obvious to the viewer, but slow and even throughout). "
                    "No rotation, no pan, no tilt, no shake, no zoom burst, no speed "
                    "change, no sudden stops. Photorealistic, "
                    "no text distortion, no watermark, no people entering frame.")
                res = videoapi.generate(
                    cfg, src, out_dir, prompt, duration=int(round(dur)),
                    resolution=(cfg.get("resolution") or "720p"), ratio=ratio,
                    generate_audio=generate_audio, watermark=watermark,
                    camera_fixed=False,
                    progress=lambda pct, msg: progress(
                        int(12 + 68 * i / n + pct * 0.68 / n), 100, msg))
                ai_seg = res["file"]
                # 2026-11-23「有一张图完全定格」兜底：AI 偶发抽帧成静态图。
                # 检测到静止则丢弃该 AI 段，走本地 CM 运镜重渲，保证成片每张都在动。
                if _is_still_video(ai_seg):
                    raise RuntimeError("AI output is a still frame")
                seg = ai_seg
                shots.append({"index": i + 1, "engine": "ai",
                              "seconds": round(dur, 2), "path": seg,
                              "task_id": res.get("task_id")})
            except BaseException as e:
                if "still frame" not in str(e):
                    traceback.print_exc()
                ai_degraded += 1
                if "still frame" in str(e):
                    warnings.append("photo %d AI 段静止（抽帧失败）-> 改用本地运镜重渲" % (i + 1))
                else:
                    warnings.append("photo %d AI failed (%s) -> fell back to camera move" %
                                    (i + 1, type(e).__name__))
                lay, mot = _render_code_segment(src, seg, layouts[i],
                                                int(round(dur)), ratio, i, warnings)
                shots.append({"index": i + 1, "engine": "code",
                              "seconds": round(dur, 2), "path": seg, "layout": lay,
                              "motion": round(mot, 2), "fallback": True})
        else:
            lay = layouts[i]
            progress(int(12 + 68 * i / n), 100,
                     "Camera move on photo %d/%d (%s)..." % (i + 1, n, lay))
            lay, mot = _render_code_segment(src, seg, lay, int(round(dur)),
                                            ratio, i, warnings)
            shots.append({"index": i + 1, "engine": "code",
                          "seconds": round(dur, 2), "path": seg, "layout": lay,
                          "motion": round(mot, 2)})
        segments.append(seg)

    progress(82, 100, "Stitching %d clips..." % n)
    compose.concat_segments(segments, out, progress=lambda d, t: progress(
        82 + int(12 * d / max(t, 1)), 100, "Stitching..."))
    secs = sum(durs)
    return {"file": out, "secs": round(secs, 2), "shots": shots,
            "ai_count": len(ai_idx) - ai_degraded,
            "code_count": n - (len(ai_idx) - ai_degraded),
            "ai_degraded": ai_degraded, "ratio": ratio,
            "warnings": warnings, "decisions": decision_log}
