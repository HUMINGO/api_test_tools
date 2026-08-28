"""Dependency-free local server for the API debugging workbench."""

from __future__ import annotations

import base64
import argparse
import gzip
import json
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from decrypt import debug_decrypt


ROOT = Path(__file__).resolve().parent
STATIC_DIR = ROOT / "static"
MAX_BODY_SIZE = 10 * 1024 * 1024


class ApiWorkbenchHandler(SimpleHTTPRequestHandler):
    server_version = "ApiWorkbench/1.0"

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def do_POST(self) -> None:
        if self.path == "/api/request":
            self._proxy_request()
            return
        self.send_error(404)

    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"[{self.log_date_time_string()}] {fmt % args}")

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _proxy_request(self) -> None:
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            if content_length > MAX_BODY_SIZE:
                self._send_json(413, {"error": "请求配置超过 10 MB 限制"})
                return
            config = json.loads(self.rfile.read(content_length) or b"{}")
            result = execute_request(config)
            self._send_json(200, result)
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            self._send_json(400, {"error": f"请求配置无效：{exc}"})
        except Exception as exc:  # Keep the local workbench responsive on network errors.
            self._send_json(502, {"error": f"请求失败：{exc.__class__.__name__}: {exc}"})


def pairs_to_dict(items: Any) -> dict[str, str]:
    result: dict[str, str] = {}
    for item in items or []:
        if item.get("enabled", True) and str(item.get("key", "")).strip():
            result[str(item["key"]).strip()] = str(item.get("value", ""))
    return result


def decrypt_response_content(content: str) -> tuple[str, bool, str | None]:
    """Decrypt a JSON ``data`` field or a direct encrypted string when detected."""
    encrypted: str | None = None
    try:
        payload = json.loads(content)
        if isinstance(payload, dict) and isinstance(payload.get("data"), str):
            encrypted = payload["data"].strip()
        elif isinstance(payload, str):
            encrypted = payload.strip()
    except json.JSONDecodeError:
        encrypted = content.strip()

    if not encrypted or ":" not in encrypted:
        return content, False, None

    try:
        iv_b64, ciphertext_b64 = encrypted.split(":", 1)
        iv = base64.b64decode(iv_b64, validate=True)
        ciphertext = base64.b64decode(ciphertext_b64, validate=True)
    except (ValueError, TypeError):
        return content, False, None
    if len(iv) != 16 or not ciphertext or len(ciphertext) % 16:
        return content, False, None

    try:
        return debug_decrypt(encrypted), True, None
    except ValueError as exc:
        return content, False, str(exc)


def execute_request(config: dict[str, Any]) -> dict[str, Any]:
    method = str(config.get("method", "GET")).upper()
    if method not in {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}:
        raise ValueError("不支持的请求方式")

    url = str(config.get("url", "")).strip()
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("URL 必须是有效的 http:// 或 https:// 地址")

    params = [(item["key"], str(item.get("value", ""))) for item in config.get("params", [])
              if item.get("enabled", True) and str(item.get("key", "")).strip()]
    if params:
        existing = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
        query = urllib.parse.urlencode(existing + params)
        url = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, query, parsed.fragment))

    headers = pairs_to_dict(config.get("headers"))
    # These values are recalculated by the HTTP client; replaying logged values can
    # produce an invalid request when the imported body was reformatted.
    for managed_header in ("Content-Length", "Transfer-Encoding", "Connection"):
        for key in list(headers):
            if key.lower() == managed_header.lower():
                headers.pop(key)
    headers.setdefault("User-Agent", "API-Workbench/1.0")
    body: bytes | None = None
    body_type = str(config.get("bodyType", "none"))

    if method not in {"GET", "HEAD"}:
        if body_type == "json":
            raw_json = config.get("rawBody", "") or "{}"
            parsed_json = json.loads(raw_json)
            body = json.dumps(parsed_json, ensure_ascii=False).encode("utf-8")
            headers.setdefault("Content-Type", "application/json; charset=utf-8")
        elif body_type == "form":
            body = urllib.parse.urlencode(pairs_to_dict(config.get("form"))).encode("utf-8")
            headers.setdefault("Content-Type", "application/x-www-form-urlencoded")
        elif body_type == "raw":
            body = str(config.get("rawBody", "")).encode("utf-8")
            headers.setdefault("Content-Type", "text/plain; charset=utf-8")

    timeout = max(1, min(float(config.get("timeout", 30)), 300))
    request = urllib.request.Request(url=url, data=body, headers=headers, method=method)
    started = time.perf_counter()

    try:
        response = urllib.request.urlopen(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        response = exc

    raw = response.read(MAX_BODY_SIZE + 1)
    truncated = len(raw) > MAX_BODY_SIZE
    raw = raw[:MAX_BODY_SIZE]
    encoding = (response.headers.get("Content-Encoding") or "").lower()
    try:
        if encoding == "gzip":
            raw = gzip.decompress(raw)
        elif encoding == "deflate":
            raw = zlib.decompress(raw)
    except (OSError, zlib.error):
        pass

    content_type = response.headers.get("Content-Type", "")
    charset = response.headers.get_content_charset() or "utf-8"
    is_text = any(token in content_type.lower() for token in ("text/", "json", "xml", "javascript", "html", "form"))
    if is_text:
        content = raw.decode(charset, errors="replace")
        content_encoding = "text"
    else:
        content = base64.b64encode(raw).decode("ascii")
        content_encoding = "base64"

    decrypted = False
    decrypt_error = None
    if content_encoding == "text" and config.get("decryptResponse", True):
        content, decrypted, decrypt_error = decrypt_response_content(content)

    return {
        "status": response.status,
        "reason": response.reason,
        "elapsedMs": round((time.perf_counter() - started) * 1000),
        "size": len(raw),
        "url": response.geturl(),
        "headers": list(response.headers.items()),
        "contentType": content_type,
        "contentEncoding": content_encoding,
        "body": content,
        "decrypted": decrypted,
        "decryptError": decrypt_error,
        "truncated": truncated,
    }


def run() -> None:
    parser = argparse.ArgumentParser(description="启动本地 API 调试台")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址，默认 127.0.0.1")
    parser.add_argument("--port", default=9876, type=int, help="监听端口，默认 9876")
    args = parser.parse_args()
    host, port = args.host, args.port
    server = ThreadingHTTPServer((host, port), ApiWorkbenchHandler)
    print(f"API 调试台已启动：http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
    finally:
        server.server_close()


if __name__ == "__main__":
    run()
