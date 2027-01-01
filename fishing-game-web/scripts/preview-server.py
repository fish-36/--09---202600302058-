"""本地预览服务：与 server.js / AGENTS.md 保持同一接口契约与存档字段约束。

仅在未安装 Node.js 的环境中用于预览；完整交付后端为标准 Node 实现 server.js。
启动：python scripts/preview-server.py
"""

from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote
import json
import mimetypes
import os
import re
import sys
import threading

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT / "public"
SAVE_FILE = Path(os.environ.get("SAVE_FILE", ROOT / "data" / "save.json"))
HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "3000"))
RECORD_FIELDS = ["recordId", "playerName", "score", "goldCoin", "lastPlayAt"]
MAX_VALUE = 1000000
ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,48}$")
WRITE_LOCK = threading.Lock()

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}


def send_json(handler, status, payload):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def ok(handler, data, status=200, message="ok"):
    send_json(handler, status, {"ok": True, "code": 0, "message": message, "data": data})


def fail(handler, code, message, status=400):
    send_json(handler, status, {"ok": False, "code": code, "message": message, "data": None})


def load_store():
    if not SAVE_FILE.exists():
        return {"records": []}
    try:
        store = json.loads(SAVE_FILE.read_text(encoding="utf-8"))
        if not isinstance(store, dict) or not isinstance(store.get("records"), list):
            raise ValueError("invalid shape")
        return store
    except Exception:
        raise ValueError("存档文件损坏，请检查 data/save.json")


def save_store(store):
    SAVE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = SAVE_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(store, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, SAVE_FILE)


def check_number(value, field):
    if isinstance(value, bool) or not isinstance(value, int) or value < 0 or value > MAX_VALUE:
        return f"{field} 必须为 0 到 {MAX_VALUE} 之间的整数"
    return None


def make_record(record_id, player_name, score, gold_coin, last_play_at):
    return {
        "recordId": record_id,
        "playerName": player_name.strip(),
        "score": score,
        "goldCoin": gold_coin,
        "lastPlayAt": last_play_at,
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("[preview] " + (fmt % args) + "\n")

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/api/health":
            ok(self, {"status": "up", "host": HOST, "persistence": "json"})
            return
        if path == "/api/save":
            try:
                store = load_store()
            except ValueError as e:
                fail(self, 50001, str(e), 500)
                return
            q = parse_qs(parsed.query).get("recordId")
            if q:
                found = next((r for r in store["records"] if r["recordId"] == q[0]), None)
                if not found:
                    fail(self, 40004, "存档记录不存在", 404)
                else:
                    ok(self, found)
            else:
                ok(self, store["records"])
            return
        self.serve_static(path)

    def do_POST(self):
        self.handle_write("POST")

    def do_PUT(self):
        self.handle_write("PUT")

    def handle_write(self, method):
        parsed = urlparse(self.path)
        if parsed.path != "/api/save":
            fail(self, 40008, "接口不存在", 404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            fail(self, 40008, "请求体长度不合法")
            return
        if length > 65536:
            fail(self, 40008, "请求体过大")
            return
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            fail(self, 40008, "请求体不是合法 JSON")
            return
        if not isinstance(body, dict):
            fail(self, 40008, "请求体必须是对象")
            return

        allowed = ["recordId", "playerName", "score", "goldCoin"] if method == "POST" else ["recordId", "score", "goldCoin", "playerName"]
        extra = [k for k in body if k not in allowed]
        if extra:
            fail(self, 40005, "不允许的额外字段: " + ", ".join(extra))
            return

        record_id = body.get("recordId")
        if not isinstance(record_id, str) or not ID_PATTERN.match(record_id):
            fail(self, 40006, "recordId 缺失或格式非法（仅允许 1-48 位字母、数字、下划线、连字符）")
            return

        now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        with WRITE_LOCK:
            try:
                store = load_store()
            except ValueError as e:
                fail(self, 50001, str(e), 500)
                return
            records = store["records"]

            if method == "POST":
                name = body.get("playerName")
                if name is None or (isinstance(name, str) and name.strip() == ""):
                    fail(self, 40002, "缺少 playerName")
                    return
                if not isinstance(name, str) or len(name.strip()) > 24:
                    fail(self, 40007, "playerName 长度不合法")
                    return
                for field in ("score", "goldCoin"):
                    err = check_number(body.get(field), field)
                    if err:
                        fail(self, 40003, err)
                        return
                if any(r["recordId"] == record_id for r in records):
                    fail(self, 40001, "存档 recordId 已存在")
                    return
                record = make_record(record_id, name, body["score"], body["goldCoin"], now)
                records.append(record)
                save_store(store)
                ok(self, record, 201, "存档创建成功")
                return

            index = next((i for i, r in enumerate(records) if r["recordId"] == record_id), None)
            if index is None:
                fail(self, 40004, "存档记录不存在，拒绝更新", 404)
                return
            if "playerName" in body:
                name = body["playerName"]
                if name is None or (isinstance(name, str) and name.strip() == ""):
                    fail(self, 40002, "缺少 playerName")
                    return
                if not isinstance(name, str) or len(name.strip()) > 24:
                    fail(self, 40007, "playerName 长度不合法")
                    return
            for field in ("score", "goldCoin"):
                if field in body:
                    err = check_number(body[field], field)
                    if err:
                        fail(self, 40003, err)
                        return
            current = records[index]
            record = make_record(
                record_id,
                body["playerName"] if "playerName" in body else current["playerName"],
                body["score"] if "score" in body else current["score"],
                body["goldCoin"] if "goldCoin" in body else current["goldCoin"],
                now,
            )
            records[index] = record
            save_store(store)
            ok(self, record, 200, "存档更新成功")

    def serve_static(self, path):
        if path == "/":
            rel = "index.html"
        else:
            rel = unquote(path).lstrip("/")
        target = (PUBLIC_DIR / rel).resolve()
        if target != PUBLIC_DIR and PUBLIC_DIR not in target.parents:
            fail(self, 40008, "非法路径", 403)
            return
        if not target.exists() or not target.is_file():
            fail(self, 40008, "资源不存在", 404)
            return
        ctype = MIME.get(target.suffix.lower(), mimetypes.guess_type(str(target))[0] or "application/octet-stream")
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"捕鱼小游戏预览服务已启动: http://{HOST}:{PORT}")
    print(f"存档文件: {SAVE_FILE}")
    server.serve_forever()
