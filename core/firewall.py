# -*- coding: utf-8 -*-
"""
应用防火墙（WAF）+ 拦截规则 + 存量测试账号清理（2026-12-25）
=============================================================
背景：Strix 自动化渗透扫描注册了 strix.<ts>.<rand>@example.com 测试账号，
      写进 email_map.json 后污染客户列表。IT 不执行命令、线上仅靠 GitHub
      15 分钟自动更新生效，因此规则默认在代码层开启，不依赖 config.json。

设计原则：
  - 纯标准库、零新依赖；guard() 最前面一票否决，登录/登记入口二次校验。
  - 默认开启（DEFAULT_ENABLED=True）；_ledger/firewall.json 只存开关/自定义
    黑名单/拦截日志/内存封禁，缺失时自动按默认规则工作。
  - Cloudflare 真实访客 IP 优先（CF-Connecting-IP > X-Real-IP >
    X-Forwarded-For 首段）；若拿不到真实访客 IP 且回源 IP 是公网地址，
    则跳过限流，绝不把 Cloudflare 回源 IP 当成单个访客误封全部客户。
  - 白名单 UA 放行 curl/python-requests 等探针客户端，避免误伤 IT 只读探针。
  - 清理接口只针对命中黑名单的测试账号，且需 admin 鉴权，不碰真实客户。
"""
import ipaddress
import json
import os
import re
import threading
import time
from urllib.parse import unquote

DEFAULT_ENABLED = True

# RFC 2606 保留域名 + 常见占位测试域：真实客户不会使用
DEFAULT_BLOCKED_DOMAINS = [
    "example.com", "example.org", "example.net", "example.edu",
    "test.com", "testing.com", "invalid", "localhost", "localdomain",
]

# 渗透扫描器固定邮箱前缀 / 关键词
DEFAULT_BLOCKED_PREFIXES = [
    "strix.", "strix-", "strix@", "pentest", "sqlmap", "nmap",
    "nikto", "burp", "acunetix", "fuzz-", "scanner@", "webscan",
]

# 渗透扫描器 UA 特征（不含 curl / python-requests / Go-http-client 等探针 UA）
DEFAULT_BLOCKED_UA = [
    "strix", "sqlmap", "nikto", "nmap", "masscan", "acunetix",
    "nessus", "burp", "zgrab", "wpscan", "dirbuster", "gobuster",
    "ffuf", "nuclei", "havij", "metasploit", "openvas", "qualys",
    "appscan", "webinspect", "dotsqli", "commix", "hydra",
]

# 漏洞探测路径特征（不含 /api/ops/ledger-probe 等正常业务接口）
DEFAULT_BLOCKED_PATHS = [
    "/.env", "/.git/", "/.svn/", "/wp-admin", "/wp-login.php",
    "xmlrpc.php", "phpinfo", "/../", "%2e%2e", "/actuator/",
    "/swagger", "/boaform/", "/cgi-bin/", "/etc/passwd",
    "/api/admin/reset", "/server-status", "/.well-known/acme-challenge/../",
]

# 登录类端点做 IP 频率限制（其他接口不限流，避免误伤出片/加载）
LOGIN_PATHS = frozenset({
    "/api/login", "/api/login/direct", "/api/enter", "/api/ops/login",
})

DEFAULT_RATE = {
    "login_window_sec": 60,   # 统计窗口
    "login_max": 20,          # 窗口内单 IP 最大登录尝试次数
    "ban_sec": 300,           # 超限封禁时长
}

DEFAULT_STATE = {
    "enabled": DEFAULT_ENABLED,
    "blocked_domains": DEFAULT_BLOCKED_DOMAINS,
    "blocked_prefixes": DEFAULT_BLOCKED_PREFIXES,
    "blocked_ua": DEFAULT_BLOCKED_UA,
    "blocked_paths": DEFAULT_BLOCKED_PATHS,
    "blocked_emails": [],
    "ip_whitelist": ["127.0.0.1", "::1"],
    "rate": DEFAULT_RATE,
    "logs": [],
    "bans": {},
}

_MAX_LOGS = 300
_LOCK = threading.Lock()
_STATE = None
_PATH = None
_HITS = {}          # {(ip, path): [timestamps]}
_BANS = {}          # {ip: unban_epoch}


def init(base_dir):
    """加载状态文件；不存在则使用默认规则（默认开启）。"""
    global _STATE, _PATH, _BANS
    _PATH = os.path.join(base_dir, "_ledger", "firewall.json")
    try:
        os.makedirs(os.path.dirname(_PATH), exist_ok=True)
        with open(_PATH, "r", encoding="utf-8") as f:
            loaded = json.load(f)
    except Exception:
        loaded = {}
    st = dict(DEFAULT_STATE)
    for k, v in loaded.items():
        if k in ("logs", "bans"):
            continue
        if k == "rate" and isinstance(v, dict):
            r = dict(DEFAULT_RATE)
            r.update(v)
            st["rate"] = r
        else:
            st[k] = v
    st["enabled"] = bool(st.get("enabled", DEFAULT_ENABLED))
    st["logs"] = list(loaded.get("logs") or [])[:_MAX_LOGS]
    _STATE = st
    now = time.time()
    _BANS = {str(k): float(v) for k, v in (loaded.get("bans") or {}).items()
             if float(v) > now}
    return st


def _st():
    if _STATE is None:
        init(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    return _STATE


def _save():
    if not _PATH:
        return
    try:
        st = _st()
        data = dict(st)
        with _LOCK:
            data["bans"] = {k: v for k, v in _BANS.items() if v > time.time()}
        tmp = _PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        os.replace(tmp, _PATH)
    except Exception:
        pass


def enabled():
    return bool(_st().get("enabled", DEFAULT_ENABLED))


def set_enabled(flag):
    st = _st()
    st["enabled"] = bool(flag)
    _log("config", "firewall_enabled", "on" if st["enabled"] else "off", "-", "-")
    _save()
    return st["enabled"]


def _log(rule, reason, ip, path, detail):
    st = _st()
    entry = {"ts": int(time.time()), "time": time.strftime("%Y-%m-%d %H:%M:%S"),
             "rule": rule, "reason": reason, "ip": ip, "path": path,
             "detail": str(detail or "")[:200]}
    with _LOCK:
        st["logs"].insert(0, entry)
        if len(st["logs"]) > _MAX_LOGS:
            del st["logs"][_MAX_LOGS:]
    _save()


def client_ip(headers, peer):
    """Cloudflare 真实访客 IP 优先；返回 (ip, is_real_client)。"""
    hdrs = {str(k).lower(): str(v) for k, v in (headers or {}).items()}
    cf = (hdrs.get("cf-connecting-ip") or "").strip()
    if cf:
        return cf, True
    real = (hdrs.get("x-real-ip") or "").strip()
    if real:
        return real, True
    xff = (hdrs.get("x-forwarded-for") or "").strip()
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first, True
    return str(peer or "-"), False


def _ip_in_whitelist(ip):
    st = _st()
    for item in (st.get("ip_whitelist") or []):
        if str(item).strip() == ip:
            return True
    return False


def email_blocked(email):
    """返回命中的规则名，未命中返回 None。"""
    em = str(email or "").strip().lower()
    if not em or "@" not in em:
        return None
    st = _st()
    _local, _, domain = em.partition("@")
    if not enabled():
        return None
    if em in [str(x).strip().lower() for x in (st.get("blocked_emails") or []) if str(x).strip()]:
        return "email_blacklist"
    doms = [str(x).strip().lower() for x in (st.get("blocked_domains") or []) if str(x).strip()]
    if domain in doms or any(domain.endswith("." + d) for d in doms):
        return "blocked_domain"
    prefs = [str(x).strip().lower() for x in (st.get("blocked_prefixes") or []) if str(x).strip()]
    for p in prefs:
        if p.endswith("@"):
            if em.startswith(p):
                return "scanner_prefix"
        elif _local.startswith(p) or em.startswith(p):
            return "scanner_prefix"
    return None


def _ua_blocked(ua):
    s = str(ua or "").lower()
    if not s or not enabled():
        return None
    for kw in (_st().get("blocked_ua") or []):
        k = str(kw).strip().lower()
        if k and k in s:
            return k
    return None


def _path_blocked(path):
    raw = str(path or "")
    low = raw.lower()
    dec = unquote(low)
    for pat in (_st().get("blocked_paths") or []):
        p = str(pat).strip().lower()
        if p and (p in low or p in dec):
            return p
    return None


def _rate_blocked(ip, path, is_real_client):
    if not enabled() or path not in LOGIN_PATHS or not is_real_client:
        return None
    if _ip_in_whitelist(ip):
        return None
    st = _st()
    rate = st.get("rate") or DEFAULT_RATE
    win = max(5, int(rate.get("login_window_sec") or 60))
    mx = max(1, int(rate.get("login_max") or 20))
    ban = max(10, int(rate.get("ban_sec") or 300))
    now = time.time()
    with _LOCK:
        if _BANS.get(ip, 0) > now:
            return "ip_banned"
        key = (ip, path)
        hist = [t for t in _HITS.get(key, []) if now - t < win]
        hist.append(now)
        _HITS[key] = hist
        if len(hist) > mx:
            _BANS[ip] = now + ban
            return "rate_limit"
    return None


def check_request(headers, peer, path, method="GET"):
    """guard() 最前面调用。返回 (allowed, block_reason_dict)。"""
    if not enabled():
        return True, None
    ip, is_real = client_ip(headers, peer)
    # 1) 封禁 IP 优先（即使非登录路径也拒绝）
    now = time.time()
    with _LOCK:
        if _BANS.get(ip, 0) > now and not _ip_in_whitelist(ip):
            _log("ip_ban", "ip_banned", ip, path, "until=%d" % _BANS[ip])
            return False, {"rule": "ip_ban", "reason": "ip_banned"}
    # 2) UA 扫描器特征
    ua = (headers or {}).get("User-Agent") or (headers or {}).get("user-agent") or ""
    ku = _ua_blocked(ua)
    if ku:
        _log("ua", "scanner_ua", ip, path, ku)
        return False, {"rule": "ua", "reason": "scanner_ua"}
    # 3) 漏洞探测路径
    kp = _path_blocked(path)
    if kp:
        _log("path", "probe_path", ip, path, kp)
        return False, {"rule": "path", "reason": "probe_path"}
    # 4) 登录端点 IP 频率限制
    kr = _rate_blocked(ip, path, is_real)
    if kr:
        _log("rate", kr, ip, path, "method=%s" % method)
        return False, {"rule": "rate", "reason": kr}
    return True, None


def check_email(headers, peer, path, email):
    """登录/登记入口二次校验邮箱。返回 (allowed, rule)。"""
    if not enabled():
        return True, None
    rule = email_blocked(email)
    if rule:
        ip, _ = client_ip(headers, peer)
        _log("email", rule, ip, path, str(email or "")[:120])
        return False, rule
    return True, None


def view():
    """后台面板展示用：规则 + 统计 + 最近日志。"""
    st = _st()
    now = time.time()
    with _LOCK:
        bans = {k: int(v - now) for k, v in _BANS.items() if v > now}
    logs = list(st.get("logs") or [])
    return {
        "enabled": bool(st.get("enabled", DEFAULT_ENABLED)),
        "api_ver": "firewall-20261225",
        "rules": {
            "blocked_domains": st.get("blocked_domains") or [],
            "blocked_prefixes": st.get("blocked_prefixes") or [],
            "blocked_ua": st.get("blocked_ua") or [],
            "blocked_paths": st.get("blocked_paths") or [],
            "blocked_emails": st.get("blocked_emails") or [],
            "ip_whitelist": st.get("ip_whitelist") or [],
            "rate": st.get("rate") or DEFAULT_RATE,
        },
        "stats": {
            "blocked_total": len(logs),
            "blocked_today": sum(1 for x in logs if x.get("ts", 0) >= int(time.time()) - 86400),
            "active_bans": len(bans),
            "bans": bans,
        },
        "logs": logs[:80],
    }


def add_blacklist(kind, value):
    """手动加黑名单邮箱/域名；kind in ('email','domain')。"""
    st = _st()
    v = str(value or "").strip().lower()
    if not v:
        return False
    key = "blocked_emails" if kind == "email" else "blocked_domains"
    arr = st.setdefault(key, [])
    if v not in arr:
        arr.append(v)
        _log("config", "add_" + key, "-", "-", v)
        _save()
    return True


def remove_blacklist(kind, value):
    st = _st()
    v = str(value or "").strip().lower()
    key = "blocked_emails" if kind == "email" else "blocked_domains"
    arr = st.setdefault(key, [])
    if v in arr:
        arr.remove(v)
        _log("config", "remove_" + key, "-", "-", v)
        _save()
        return True
    return False


def is_blocked_cid(cid, email_map):
    """客户列表/仪表盘过滤用：cid 对应的邮箱命中黑名单则 True。"""
    rec = (email_map or {}).get(str(cid)) or {}
    return bool(email_blocked(rec.get("email")))


def cleanup_accounts(emails=None, cids=None, base_dir=None, only_blocked=True):
    """清理测试账号在 email_map.json 与账本四表的所有记录。

    返回 {"cids": [...], "removed": {table: n}, "emap_removed": n, "skipped": [...]}。
    only_blocked=True 时拒绝清理未命中黑名单的邮箱，防止误删真实客户。
    """
    import sqlite3
    base = base_dir or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    emap_path = os.path.join(base, "_ledger", "email_map.json")
    db_path = os.path.join(base, "_ledger", "quota.sqlite3")
    try:
        emap = json.load(open(emap_path, encoding="utf-8"))
    except Exception:
        emap = {}
    want_emails = {str(x).strip().lower() for x in (emails or []) if str(x).strip()}
    want_cids = {str(x).strip() for x in (cids or []) if str(x).strip()}
    targets = set()
    skipped = []
    for cid, rec in emap.items():
        em = str((rec or {}).get("email") or "").strip().lower()
        if str(cid) in want_cids or (em and em in want_emails):
            if only_blocked and not email_blocked(em):
                skipped.append({"cid": cid, "email": em, "reason": "not_blocked"})
                continue
            targets.add(str(cid))
    # 账本里可能有已无 email_map 的残留 cid（按 email 精确匹配不到时按 cid 指定）
    if not only_blocked:
        targets |= want_cids
    if not targets:
        return {"cids": [], "removed": {}, "emap_removed": 0, "skipped": skipped}
    removed = {}
    with _LOCK:
        if os.path.exists(db_path):
            c = sqlite3.connect(db_path, timeout=15)
            try:
                for table in ("holds", "ledger", "generations", "topups"):
                    n = 0
                    for cid in targets:
                        cur = c.execute("DELETE FROM " + table + " WHERE customer_id=?", (cid,))
                        n += cur.rowcount
                    removed[table] = n
                c.commit()
            finally:
                c.close()
        emap_removed = 0
        for cid in targets:
            if str(cid) in emap:
                del emap[str(cid)]
                emap_removed += 1
        tmp = emap_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(emap, f, ensure_ascii=False, indent=1)
        os.replace(tmp, emap_path)
    _log("cleanup", "purge_test_accounts", "-", "-",
         "cids=%s emap=%d" % (",".join(sorted(targets)), emap_removed))
    return {"cids": sorted(targets), "removed": removed,
            "emap_removed": emap_removed, "skipped": skipped}
