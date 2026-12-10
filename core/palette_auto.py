# -*- coding: utf-8 -*-
"""配色灵感拼图模板 · 工作台内部适配层。

对外两个函数：
  match_photo(path)        -> (色系key, 信息dict, 置信度, 排序列表)  快速，毫秒级
  render(photo, out_dir)   -> {static, video, report, key, name, hex, ...}  约 35s

素材库、BGM 路径集中在此文件顶部常量；换素材库只改这里。
出片逻辑复用 core/auto_pipeline.py（v15 固定布局 + 两幕视频 + BGM）。
"""
import os
import time

from core import color_match
from core import auto_pipeline as ap

# 素材根目录：优先用随包 _palette_assets（内网/线上），找不到才回退到开发机本地盘。
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_PACK_SRC = os.path.join(_ROOT, "_palette_assets")
SRC_ROOT = _PACK_SRC if os.path.isdir(_PACK_SRC) else r"E:\推广素材\素材图\8"
_PACK_BGM = os.path.join(_PACK_SRC, "_bgm", "soft_vow.mp3")
BGM = _PACK_BGM if os.path.isfile(_PACK_BGM) else r"E:\360MoveData\Users\Admin\Desktop\BGM\Soft Vow.wav"

# 让 color_match 与 auto_pipeline 指向工作台内素材库
color_match.SRC = SRC_ROOT
ap.SRC_ROOT = SRC_ROOT
ap.INVITE = os.path.join(SRC_ROOT, "WPL0176-白纱珍珠.png")
ap.BGM = BGM


def match_photo(path):
    """返回 (key, info, conf, ranked)；info 含 name/rgb/hex/scenes。

    注意：现行算法是「主体色相 vs 色卡色相」，不再使用场景图 Lab 指纹，
    所以这里**不要**再调用 build_all_fingerprints()——那会把整套素材图重算一遍，
    白花 ~7 秒（实测 35s 出片里有 6.9s 耗在这上面）。
    """
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    key, conf, ds, ranked = color_match.match(path)
    info = dict(color_match.PALETTE[key])
    return key, info, conf, ranked


def palettes():
    """给前端的色系清单（只读）。"""
    return [{"id": k, "name": v["name"], "hex": v["hex"],
             "rgb": list(v["rgb"]), "scenes": len(v["scenes"])}
            for k, v in color_match.PALETTE.items()]


def render(photo, out_dir, callback=None, key=None, enforce_product=True, ratio="9:16",
           bgm=None, silent=False):
    """出片到 out_dir。callback(msg) 用于进度回报（可选）。

    photo：客户上传的产品图。它既决定色系，也顶替请柬位的固定产品图。
    key：客户在 5 套主题色里的点选。**默认被产品图覆盖**——上传的产品图颜色
    改不了，若场景图用别的色系就会出现「青色请柬 + 酒红场景」的串色，
    违反「一条视频只一个色系」的红线。要保留旧行为传 enforce_product=False。
    返回 dict：key/name/hex/conf/static/video/report/duration_seconds。
    """
    if not os.path.isfile(photo):
        raise FileNotFoundError(photo)
    os.makedirs(out_dir, exist_ok=True)
    t0 = time.time()

    if callback:
        callback("Matching your photo to a 2027 colour…")
    matched_key, _mi, conf, ranked = match_photo(photo)
    requested_key = key if key in color_match.PALETTE else None
    locked = False
    if enforce_product or key not in color_match.PALETTE:
        key = matched_key
        locked = requested_key is not None and requested_key != matched_key
    info = dict(color_match.PALETTE[key])

    if callback:
        callback("Matched %s — collecting the scene set…" % info["name"])
    state = ap.make_state(key, product=photo, ratio=ratio)

    if callback:
        callback("Building the %s collage…" % ratio)
    base = "palette_%s" % time.strftime("%Y%m%d%H%M%S")
    static_path = os.path.join(out_dir, base + "_拼图.jpg")
    ap.make_static(state, static_path)

    if callback:
        callback("Rendering the two-act video (about 25 seconds)…")
    silent_path = os.path.join(out_dir, base + "_silent.mp4")
    video_path = os.path.join(out_dir, base + "_视频BGM.mp4")
    total, elapsed = ap.render_silent(state, silent_path)
    if silent:
        # 客户在 Step4 选「No Music」：直接用无声成片
        os.replace(silent_path, video_path)
        bgm_used = None
    else:
        if callback:
            callback("Adding the soundtrack…")
        ap.mix_bgm(silent_path, video_path, state["video_dur"], bgm=bgm)
        try:
            os.remove(silent_path)
        except OSError:
            pass
        bgm_used = os.path.basename(bgm or BGM)

    scenes = {r: os.path.basename(p) for r, p in state["scenes"].items()}
    report = "\n".join([
        "photo: " + photo,
        "invite: customer product photo (%s)" % state.get("invite_mode", "fixed"),
        "matched: %s (%s %s) conf=%.3f" % (key, info["name"], info["hex"], conf),
        "ranked: " + ", ".join("%s=%.4f" % (k, d) for k, d in ranked),
        "colour lock: " + ("ON — requested %s ignored, kept %s to stay single-colour-family"
                           % (requested_key, key) if locked else "ON — follows the product photo"),
        "static: " + static_path,
        "video: " + video_path,
        "music: " + (bgm_used or "none"),
        "ratio: %s (%dx%d, %d frames)" % (state["ratio"], state["W"], state["H"], total),
        "scenes: " + ", ".join("%s=%s" % (r, f) for r, f in scenes.items()),
    ])
    report_path = os.path.join(out_dir, base + "_报告.txt")
    with open(report_path, "w", encoding="utf-8") as f:
        f.write(report)

    return {"key": key, "name": info["name"], "hex": info["hex"],
            "rgb": list(info["rgb"]), "conf": round(conf, 3),
            "locked": locked, "requested_key": requested_key,
            "invite_mode": state.get("invite_mode", "fixed"),
            "ratio": state["ratio"], "width": state["W"], "height": state["H"],
            "ranked": [{"id": k, "dist": round(d, 4)} for k, d in ranked],
            "static": os.path.basename(static_path),
            "video": os.path.basename(video_path),
            "report": os.path.basename(report_path),
            "scenes": scenes,
            "music": bgm_used,
            "frames": total, "duration": round(state["video_dur"], 2),
            "elapsed": round(time.time() - t0, 1)}
