# -*- coding: utf-8 -*-
"""JP 登录中转服务（2026-11-26 按 IT 口径新增）。

架构（IT 要求）：工作台收客户账密 → 自有服务器（固定 IP）请求 JP 验证。
  沙箱/前端 ──POST /auth/relay──▶ 本服务 ──▶ https://www.janicepaper.com/rest/V1/...
                                      （Magento 原生接口，密码只透传，不落盘不记日志）

部署（宝塔面板）：
  1. 文件 → 新建目录（如 /www/jp_relay/）→ 上传本文件 + config.json（含 account.auth_api 段）
  2. 网站 → Python项目 → 添加项目 → 项目路径选该目录，启动文件 auth_relay.py，端口 8900
  3. 防火墙/安全组放行 8900（或在 Python 项目里配外网映射）
  4. 云服务器安全组同样放行该端口

接口：
  GET  /            → {"ok": true, "service": "jp-auth-relay"}（健康检查）
  POST /auth/relay  → 头 X-Relay-Key: <relay_key>，体 {"email","password"}
       200 {"ok":true,"identity":{customer_id,email,name,group,plan}}
       401 unauthorized / invalid_credentials
       403 account_disabled
       503 auth_unavailable（Magento 不可达）
"""
import hmac
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import urllib.request
import urllib.error

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)
from providers import MagentoRestProvider, AccountLocked, AuthUnavailable  # noqa: E402


def load_config():
    with open(os.path.join(BASE, "config.json"), "r", encoding="utf-8") as f:
        return json.load(f)


_CFG = load_config()
_AA = (_CFG.get("account") or {}).get("auth_api") or {}


class Handler(BaseHTTPRequestHandler):
    server_version = "JPRelay/1.0"

    def log_message(self, fmt, *args):
        # 只记访问行，绝不记请求体（密码不进日志）
        sys.stdout.write("[relay] %s - %s\n" % (self.address_string(), fmt % args))
        sys.stdout.flush()

    def _json(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        self._json({"ok": True, "service": "jp-auth-relay"})

    def do_POST(self):
        if self.path.rstrip("/") not in ("/auth/relay", "/api/auth/relay"):
            return self._json({"error": "not_found"}, 404)
        key = str(_AA.get("relay_key") or "")
        got = str(self.headers.get("X-Relay-Key") or "")
        if not key or not hmac.compare_digest(got, key):
            return self._json({"error": "unauthorized"}, 401)
        try:
            n = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
        except Exception:
            return self._json({"error": "bad_request"}, 400)
        email = str(body.get("email") or "").strip().lower()
        pwd = str(body.get("password") or "")
        if not email or not pwd:
            return self._json({"error": "invalid_credentials"}, 401)
        if not _AA.get("base_url"):
            return self._json({"error": "magento not configured"}, 503)
        prov = MagentoRestProvider(
            base_url=str(_AA["base_url"]),
            timeout=int(_AA.get("timeout") or 8),
            default_plan=str(_AA.get("default_plan") or "standard"),
            group_plan_map=_AA.get("group_plan_map") or {})
        try:
            ident = prov.authenticate(email, pwd)
        except AccountLocked:
            return self._json({"error": "account_disabled"}, 403)
        except AuthUnavailable as e:
            return self._json({"error": "auth_unavailable", "detail": str(e)}, 503)
        if not ident:
            return self._json({"error": "invalid_credentials"}, 401)
        return self._json({"ok": True, "identity": ident})


if __name__ == "__main__":
    port = int(os.environ.get("PORT") or _AA.get("relay_port") or 8900)
    ThreadingHTTPServer.allow_reuse_address = True
    srv = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print("[relay] listening on 0.0.0.0:%d -> %s" % (port, _AA.get("base_url")),
          flush=True)
    srv.serve_forever()
