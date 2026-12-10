# -*- coding: utf-8 -*-
r"""
集成接口模块（/api/integration/*）
================================
目的：让「素材管理工作台」点击「发送到视频工具」后，无需人工重新上传素材，
      直接创建出一个可编辑的视频项目。

设计红线（2026-12-09）
1. 独立：全部逻辑在本模块，server.py 只做路由挂载。原有页面流程零改动。
2. 令牌不落前端：令牌只存在于 config.json / 环境变量，服务端比对，
   绝不写进任何 .html / .js。
3. 幂等：同一 sourceId 重复提交不会重复建项目（sourceId -> jobId 落盘映射）。
4. 路径白名单：只允许读取配置好的共享根目录（默认 \\Scserver\... 与 \\QJserver\...），
   禁止任意本地路径（防目录穿越 / 探测本机文件）。
5. 文件类型与数量受限：只收图片/视频，单次数量与总大小有上限。
6. 状态落盘：任务写 data/_integration/jobs/<jobId>.json，服务重启不丢。
"""
import os
import re
import json
import time
import uuid
import hmac
import shutil
import hashlib
import threading

INTEG_DIR_NAME = "_integration"
API_VERSION = "1.0"
SERVICE_NAME = "video-tool"

# 允许的媒体扩展名（图片 / 视频）
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"}
VIDEO_EXT = {".mp4", ".mov", ".webm", ".m4v", ".avi", ".mkv"}

# 目录穿越 / 危险字符
_BAD_PATH_CHARS = re.compile(r'[\x00-\x1f]')

_LOCK = threading.RLock()

# ---------------------------------------------------------------- 配置


def _cfg():
    """每次调用都重新读 config.json，避免改了配置不重启不生效。"""
    try:
        import server as _srv
        return _srv.load_config() or {}
    except Exception:
        try:
            with open(os.path.join(os.path.dirname(os.path.dirname(
                os.path.abspath(__file__))), "config.json"), "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}


def _integ_cfg():
    c = _cfg().get("integration") or {}
    if not isinstance(c, dict):
        c = {}
    return c


def get_token():
    """集成令牌：环境变量优先，其次 config.json 的 integration.token。

    红线：返回的令牌只用于服务端比对，绝不下发到任何前端资源。"""
    env = (os.environ.get("JP_INTEGRATION_TOKEN") or "").strip()
    if env:
        return env
    return str(_integ_cfg().get("token") or "").strip()


def check_token(raw):
    """校验 Bearer 令牌。返回 (ok, reason)。"""
    want = get_token()
    if not want:
        return False, "integration_token_not_configured"
    if not raw:
        return False, "missing_token"
    got = raw.strip()
    if got.lower().startswith("bearer "):
        got = got[7:].strip()
    if not got:
        return False, "missing_token"
    if not hmac.compare_digest(got, want):
        return False, "invalid_token"
    return True, ""


def allowed_roots():
    """允许读取的共享根目录。默认两条：\\\\Scserver 与 \\\\QJserver。

    可在 config.json 的 integration.allowed_roots 里增删。
    归一化为绝对路径 + 末尾反斜杠，便于做前缀匹配。
    """
    cfg = _integ_cfg()
    roots = cfg.get("allowed_roots")
    if not isinstance(roots, list) or not roots:
        roots = ["\\\\Scserver", "\\\\QJserver"]
    out = []
    for r in roots:
        try:
            s = str(r or "").strip()
            if not s:
                continue
            if not s.startswith("\\\\"):
                # 只允许 UNC 共享路径；本地盘符路径不作为白名单根
                continue
            s = os.path.abspath(s)
            if not s.endswith("\\"):
                s += "\\"
            out.append(s)
        except Exception:
            continue
    return out


def max_files():
    try:
        return max(1, min(200, int(_integ_cfg().get("max_files", 40))))
    except Exception:
        return 40


def max_total_mb():
    try:
        return max(1, min(2048, int(_integ_cfg().get("max_total_mb", 512))))
    except Exception:
        return 512


def max_file_mb():
    try:
        return max(1, min(1024, int(_integ_cfg().get("max_file_mb", 200))))
    except Exception:
        return 200


# ---------------------------------------------------------------- 路径校验


def _norm(path):
    """规范化 Windows 路径（统一分隔符、去掉尾部斜杠、解析 .. ）。"""
    s = str(path or "").strip()
    if not s:
        return ""
    s = _BAD_PATH_CHARS.sub("", s)
    s = s.replace("/", "\\")
    try:
        s = os.path.normpath(s)
    except Exception:
        pass
    return s


def resolve_allowed_path(raw):
    """把请求里的路径解析成「确实位于白名单共享根内」的真实路径。

    返回 (ok, abs_path_or_err, reason)
    任何不在白名单内的路径一律拒绝 —— 防止读取任意本地文件。
    """
    s = _norm(raw)
    if not s:
        return False, "", "empty_path"
    if not s.startswith("\\\\"):
        return False, "", "path_not_unc"
    roots = allowed_roots()
    if not roots:
        return False, "", "no_allowed_roots"
    low = s.lower()
    ok_root = False
    for root in roots:
        if low.startswith(root.lower()):
            ok_root = True
            break
    if not ok_root:
        return False, "", "path_not_in_allowed_roots"
    # 二次确认：realpath 之后仍在白名单内（防 symlink / junction 绕过）
    try:
        real = os.path.realpath(s)
        rlow = real.lower()
        if not any(rlow.startswith(r.lower()) for r in roots):
            return False, "", "path_escapes_allowed_roots"
    except Exception:
        # realpath 失败不直接放行，交给后续 isfile 判断
        pass
    return True, s, ""


def classify_ext(path):
    _, ext = os.path.splitext(path or "")
    return (ext or "").lower()


def media_kind(path):
    ext = classify_ext(path)
    if ext in IMAGE_EXT:
        return "image"
    if ext in VIDEO_EXT:
        return "video"
    return None


# ---------------------------------------------------------------- 存储


def _data_dir():
    import server as _srv
    return _srv.DATA


def integ_dir():
    d = os.path.join(_data_dir(), INTEG_DIR_NAME)
    os.makedirs(d, exist_ok=True)
    return d


def jobs_dir():
    d = os.path.join(integ_dir(), "jobs")
    os.makedirs(d, exist_ok=True)
    return d


def _job_path(job_id):
    safe = re.sub(r"[^A-Za-z0-9_\-]", "", str(job_id or ""))[:64]
    return os.path.join(jobs_dir(), safe + ".json")


def _src_map_path():
    return os.path.join(integ_dir(), "source_index.json")


def load_job(job_id):
    p = _job_path(job_id)
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def save_job(job):
    p = _job_path(job["jobId"])
    tmp = p + ".tmp-" + uuid.uuid4().hex
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(job, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, p)
    return job


def load_source_index():
    try:
        with open(_src_map_path(), "r", encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def save_source_index(d):
    p = _src_map_path()
    tmp = p + ".tmp-" + uuid.uuid4().hex
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, p)


def find_by_source(source_id):
    """幂等核心：同一 sourceId 返回已存在的 jobId。"""
    if not source_id:
        return None
    with _LOCK:
        idx = load_source_index()
        jid = idx.get(source_id)
        if not jid:
            return None
        job = load_job(jid)
        if not job:
            # 索引指向的任务已丢失，清掉映射重新创建
            idx.pop(source_id, None)
            save_source_index(idx)
            return None
        return job


def register_source(source_id, job_id):
    with _LOCK:
        idx = load_source_index()
        idx[str(source_id)] = job_id
        save_source_index(idx)


# ---------------------------------------------------------------- 状态机

# created -> processing -> ready / failed ; ready -> exported
STATUSES = ("created", "processing", "ready", "failed", "exported")


def _derive_status(job):
    """从项目实际产物推导状态（比纯人工置位可靠）。

    - 项目里已有 exports 且成片文件在 → exported
    - 项目里有成片（processed）→ ready
    - 否则用 job 里记录的 status
    """
    try:
        import server as _srv
        pid = job.get("projectId")
        if pid:
            try:
                proj = _srv.load_project(pid)
            except Exception:
                proj = None
            if proj:
                exp = proj.get("exports") or []
                if exp:
                    return "exported"
                proc = proj.get("processed") or {}
                if proc:
                    return "ready"
    except Exception:
        pass
    st = job.get("status") or "created"
    return st if st in STATUSES else "created"


def update_job_status(job_id, status=None, error=None, **extra):
    job = load_job(job_id)
    if not job:
        return None
    with _LOCK:
        if status:
            job["status"] = status if status in STATUSES else "created"
        if error is not None:
            job["error"] = error
        job["updated"] = time.time()
        job.update(extra)
        save_job(job)
    return job


# ---------------------------------------------------------------- 任务创建


def _new_job_id():
    return "video-job-" + uuid.uuid4().hex[:12]


def _editor_base():
    """对外可访问的基础地址。优先用配置里的 public_base，
    否则按当前请求 Host 推断。"""
    b = str(_integ_cfg().get("public_base") or "").strip().rstrip("/")
    if b:
        return b
    return None


def build_editor_url(job_id, request_host=None):
    base = _editor_base()
    if not base:
        if request_host:
            base = "http://" + request_host
        else:
            base = "http://127.0.0.1:%d" % int(_cfg().get("port", 8765))
    return "%s/projects/%s" % (base, job_id)


def _copy_into_project(job_id, files):
    """把共享盘素材导入新建项目的 uploads 目录。

    直接引用共享盘绝对路径会让后续出片读不到（前端按 /media/<pid>/uploads/... 取），
    因此这里做一次「复制进项目目录」，落盘文件名随机化（与 /api/upload 行为一致），
    原始文件名只进元数据。返回 (entries, errors)。
    """
    import server as _srv
    pid = job_id
    dest_dir = os.path.join(_srv.project_path(pid), "uploads")
    os.makedirs(dest_dir, exist_ok=True)
    entries, errors = [], []
    for f in files:
        src = f["abs"]
        name = f.get("name") or os.path.basename(src)
        ext = classify_ext(src)
        if not ext:
            ext = ".jpg"
        fname = uuid.uuid4().hex + ext
        target = os.path.join(dest_dir, fname)
        try:
            shutil.copy2(src, target)
        except Exception as e:
            errors.append({"path": src, "error": "copy_failed: %s" % (e.__class__.__name__)})
            continue
        entries.append({"path": target, "file": fname, "fname": name,
                        "kind": f.get("type") or "image",
                        "source_path": src, "source_id": f.get("source_id"),
                        "size": int(f.get("size") or 0)})
    return entries, errors


def create_video_job(payload, request_host=None):
    """创建视频任务。payload 见接口文档。

    返回 (http_code, response_dict)
    """
    if not isinstance(payload, dict):
        return 400, {"ok": False, "error": "invalid_payload",
                     "message": "请求体必须是 JSON 对象"}

    source_id = str(payload.get("sourceId") or "").strip()
    if not source_id:
        return 400, {"ok": False, "error": "sourceId_required",
                     "message": "缺少 sourceId（用于幂等去重）"}
    if len(source_id) > 200:
        return 400, {"ok": False, "error": "sourceId_too_long",
                     "message": "sourceId 超过 200 字符"}

    # ---- 幂等：同 sourceId 直接返回既有任务 ----
    existing = find_by_source(source_id)
    if existing:
        jid = existing["jobId"]
        return 200, {"ok": True, "jobId": jid,
                     "status": _derive_status(existing),
                     "editorUrl": build_editor_url(jid, request_host),
                     "duplicate": True,
                     "projectId": existing.get("projectId"),
                     "message": "该 sourceId 已存在，返回既有任务，未重复创建"}

    # ---- 素材校验 ----
    raw_files = payload.get("files")
    if not isinstance(raw_files, list) or not raw_files:
        return 400, {"ok": False, "error": "files_required",
                     "message": "files 不能为空（至少一个素材）"}
    if len(raw_files) > max_files():
        return 400, {"ok": False, "error": "too_many_files",
                     "message": "单次最多提交 %d 个素材，本次 %d 个" % (max_files(), len(raw_files))}

    files, rejected = [], []
    total_bytes = 0
    for item in raw_files:
        if not isinstance(item, dict):
            rejected.append({"path": str(item)[:200], "error": "invalid_file_entry"})
            continue
        raw_path = item.get("path")
        ok, resolved, reason = resolve_allowed_path(raw_path)
        if not ok:
            rejected.append({"path": str(raw_path or "")[:200], "error": reason})
            continue
        kind = media_kind(resolved)
        if not kind:
            rejected.append({"path": str(raw_path)[:200],
                             "error": "unsupported_file_type",
                             "detail": "仅支持图片与视频"})
            continue
        if not os.path.isfile(resolved):
            rejected.append({"path": str(raw_path)[:200], "error": "file_not_found"})
            continue
        try:
            size = os.path.getsize(resolved)
        except Exception:
            size = 0
        if size <= 0:
            # UNC 共享上 getsize 偶尔失败/返回 0（未预读元数据）。
            # 退化用 stat 拿 st_size；仍拿不到就按 0 处理（不阻塞主流程）。
            try:
                size = int(os.stat(resolved).st_size)
            except Exception:
                size = 0
        if size > max_file_mb() * 1024 * 1024:
            rejected.append({"path": str(raw_path)[:200], "error": "file_too_large",
                             "detail": "单文件上限 %dMB" % max_file_mb()})
            continue
        total_bytes += size
        if total_bytes > max_total_mb() * 1024 * 1024:
            return 400, {"ok": False, "error": "total_size_exceeded",
                         "message": "单次素材总大小上限 %dMB" % max_total_mb()}
        files.append({"abs": resolved, "name": item.get("name") or os.path.basename(resolved),
                      "type": item.get("type") or kind,
                      "size": size, "source_id": item.get("id") or item.get("assetId")})

    if not files:
        return 400, {"ok": False, "error": "no_valid_files",
                     "message": "没有可用素材（详见 rejected）",
                     "rejected": rejected}

    # ---- 建项目 ----
    import server as _srv
    title = str(payload.get("title") or "").strip() or ("Video job " + source_id)
    settings = payload.get("settings") if isinstance(payload.get("settings"), dict) else {}
    notes = str(payload.get("notes") or "").strip()

    job_id = _new_job_id()
    pid = job_id
    try:
        os.makedirs(_srv.project_path(pid), exist_ok=True)
        proj = {"id": pid, "name": title, "created": time.time(),
                "uploads": [], "processed": {}, "elements": [], "cameramove": [],
                "storyboards": [], "handheld_videos": [], "exports": [],
                "smart_photos": {},
                "owner_sid": None, "owner_cid": None,
                "integration": {"sourceId": source_id, "jobId": job_id,
                                "notes": notes, "settings": settings}}
        entries, copy_errors = _copy_into_project(pid, files)
        proj["uploads"] = entries
        _srv.save_project(proj)
    except Exception as e:
        return 500, {"ok": False, "error": "project_create_failed",
                     "message": "%s: %s" % (e.__class__.__name__, str(e)[:200])}

    job = {
        "jobId": job_id,
        "sourceId": source_id,
        "title": title,
        "status": "created",
        "projectId": pid,
        "editorUrl": build_editor_url(job_id, request_host),
        "notes": notes,
        "settings": settings,
        "files": [{"name": e["fname"], "type": e.get("kind"),
                   "path": e.get("source_path"), "size": e.get("size", 0)}
                  for e in entries],        "rejected": rejected,
        "copy_errors": copy_errors,
        "created": time.time(),
        "updated": time.time(),
        "error": None,
    }
    with _LOCK:
        save_job(job)
        register_source(source_id, job_id)

    return 201, {"ok": True, "jobId": job_id, "status": "created",
                 "editorUrl": job["editorUrl"], "projectId": pid,
                 "message": "视频任务已创建"}


# ---------------------------------------------------------------- 状态查询


def get_video_job(job_id, request_host=None):
    job = load_job(job_id)
    if not job:
        return 404, {"ok": False, "error": "job_not_found",
                     "message": "任务不存在或已过期：%s" % job_id}
    status = _derive_status(job)
    if status != job.get("status"):
        job["status"] = status
        try:
            save_job(job)
        except Exception:
            pass
    out = {"ok": True, "jobId": job["jobId"], "status": status,
           "editorUrl": build_editor_url(job["jobId"], request_host)}
    for k in ("sourceId", "title", "projectId", "notes", "files", "error", "created", "updated"):
        if k in job:
            out[k] = job[k]
    return 200, out


def list_video_jobs(request_host=None, limit=50):
    items = []
    try:
        for fn in os.listdir(jobs_dir()):
            if not fn.endswith(".json"):
                continue
            j = load_job(fn[:-5])
            if not j:
                continue
            j["status"] = _derive_status(j)
            j["editorUrl"] = build_editor_url(j["jobId"], request_host)
            items.append(j)
    except Exception:
        pass
    items.sort(key=lambda x: x.get("created", 0), reverse=True)
    try:
        limit = max(1, min(200, int(limit)))
    except Exception:
        limit = 50
    return {"ok": True, "jobs": items[:limit], "count": min(len(items), limit)}


# ---------------------------------------------------------------- 上传兜底


def _parse_multipart(body, boundary):
    """极简 multipart/form-data 解析：返回 {name: {"filename":..., "data":bytes}}。

    只用于「共享盘不可读时的备用上传通道」，字段少、格式标准，
    不追求完备（不处理嵌套 multipart、不处理 transfer-encoding）。
    """
    fields = {}
    sep = b"--" + boundary.encode("ascii", "ignore")
    parts = body.split(sep)
    for part in parts[1:]:
        if part[:2] == b"--":
            break
        part = part.lstrip(b"\r\n")
        if b"\r\n\r\n" not in part:
            continue
        head, data = part.split(b"\r\n\r\n", 1)
        if data.endswith(b"\r\n"):
            data = data[:-2]
        headers = head.decode("utf-8", "replace")
        name, filename = None, None
        for line in headers.split("\r\n"):
            low = line.lower()
            if low.startswith("content-disposition:"):
                m = re.search(r'name="([^"]*)"', line)
                if m:
                    name = m.group(1)
                m = re.search(r'filename="([^"]*)"', line)
                if m:
                    filename = m.group(1)
        if name:
            fields[name] = {"filename": filename, "data": data}
    return fields


def store_upload(fields, dest_dir):
    """把 multipart 字段落盘到 dest_dir，返回 entries。"""
    os.makedirs(dest_dir, exist_ok=True)
    entries = []
    for name, f in fields.items():
        data = f.get("data") or b""
        if not data:
            continue
        orig = f.get("filename") or (name + ".jpg")
        ext = classify_ext(orig)
        if not ext:
            ext = ".jpg"
        fname = uuid.uuid4().hex + ext
        target = os.path.join(dest_dir, fname)
        with open(target, "wb") as fh:
            fh.write(data)
        entries.append({"path": target, "file": fname, "fname": orig,
                        "kind": media_kind(orig) or "image", "source_path": None})
    return entries


# ---------------------------------------------------------------- 自检


def health_snapshot():
    """健康检查快照：共享盘可达性由调用方传入（服务端本地探测）。"""
    roots = []
    for r in allowed_roots():
        roots.append({"root": r, "reachable": _root_reachable(r)})
    return {"ok": True, "service": SERVICE_NAME, "version": API_VERSION,
            "tokenConfigured": bool(get_token()),
            "allowedRoots": roots,
            "limits": {"maxFiles": max_files(),
                       "maxFileMB": max_file_mb(),
                       "maxTotalMB": max_total_mb()}}


def _root_reachable(root):
    """共享根是否可用。

    注意：UNC 根目录本身常常不可列举（os.path.isdir 返回 False），
    但其下的子目录可正常访问 —— 例如 \\\\Scserver\\ 不可列，
    而 \\\\Scserver\\图片-视频 可读。所以这里做两级探测：
    先试根，再试根下第一个可见子目录，任一可用即视为可达。
    """
    base = root.rstrip("\\")
    try:
        if os.path.isdir(base):
            return True
    except Exception:
        pass
    # 已知共享盘的常用一级目录（比盲目列举更稳）
    for sub in ("图片-视频", "图片", "视频", "共享", "share"):
        try:
            if os.path.isdir(os.path.join(base, sub)):
                return True
        except Exception:
            continue
    try:
        names = os.listdir(base)
        for n in names[:20]:
            try:
                if os.path.isdir(os.path.join(base, n)):
                    return True
            except Exception:
                continue
    except Exception:
        pass
    return False
