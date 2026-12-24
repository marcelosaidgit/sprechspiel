#!/usr/bin/env python3
"""Imaginary friend: tiny notes server for your Mac.

Accepts notes from the app and saves each one as a Markdown file in
~/Documents/Imaginary friend notes/. It only accepts notes: there is no way
to list, read, change or delete notes through it. Python standard library only.
"""
import json, os, re, secrets, time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = int(os.environ.get("NOTES_PORT", "8787"))
HOME = Path.home()
NOTES_DIR = Path(os.environ.get("NOTES_DIR", HOME / "Documents" / "Imaginary friend notes"))
TOKEN_FILE = HOME / ".imaginary-friend" / "token"
ALLOWED_ORIGINS = {"https://marcelosaidgit.github.io", "http://localhost:8080", "http://localhost:8098"}
MAX_BODY = 20_000          # bytes
MAX_PER_MINUTE = 30        # notes accepted per minute, all senders together
MAX_TOTAL_BYTES = 50_000_000  # stop accepting when the notes folder reaches 50 MB
MAX_FILES = 20_000

_recent = []


def token():
    if not TOKEN_FILE.exists():
        TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
        TOKEN_FILE.write_text(secrets.token_urlsafe(18))
        TOKEN_FILE.chmod(0o600)
    return TOKEN_FILE.read_text().strip()


class Handler(BaseHTTPRequestHandler):
    server_version = "ImaginaryFriendNotes/1"

    def cors(self):
        origin = self.headers.get("Origin", "")
        if origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Max-Age", "86400")

    def reply(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self):
        # Health check only: says the server is up, reveals nothing else.
        self.reply(200, {"ok": True, "app": "Imaginary friend notes"})

    def do_POST(self):
        if self.path.rstrip("/") != "/notes":
            return self.reply(404, {"ok": False, "error": "not found"})
        if not secrets.compare_digest(self.headers.get("Authorization", ""), f"Bearer {token()}"):
            return self.reply(401, {"ok": False, "error": "wrong password"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self.reply(413, {"ok": False, "error": "note too large"})
        now = time.time()
        _recent[:] = [t for t in _recent if now - t < 60]
        if len(_recent) >= MAX_PER_MINUTE:
            return self.reply(429, {"ok": False, "error": "too many notes, try later"})
        try:
            data = json.loads(self.rfile.read(length))
        except ValueError:
            return self.reply(400, {"ok": False, "error": "bad JSON"})

        note_id = re.sub(r"[^A-Za-z0-9-]", "", str(data.get("id", "")))[:40]
        name = re.sub(r"[\x00-\x1f\x7f\s]+", " ", str(data.get("name") or "Anonymous")).strip()[:40] or "Anonymous"
        text = str(data.get("text", "")).strip()[:5000]
        if not note_id or not text:
            return self.reply(400, {"ok": False, "error": "missing id or text"})
        try:
            at = datetime.fromisoformat(str(data.get("at")).replace("Z", "+00:00")).astimezone()
        except ValueError:
            at = datetime.now().astimezone()

        NOTES_DIR.mkdir(parents=True, exist_ok=True)
        files = list(NOTES_DIR.glob("*.md"))
        if len(files) >= MAX_FILES or sum(f.stat().st_size for f in files) >= MAX_TOTAL_BYTES:
            return self.reply(507, {"ok": False, "error": "notes folder is full"})
        if any(NOTES_DIR.glob(f"*{note_id}.md")):
            return self.reply(200, {"ok": True, "duplicate": True})   # phone resent it
        # File names use only letters, digits, spaces, - and _ from the name.
        safe_name = re.sub(r"[^\w \-]", "_", name, flags=re.UNICODE).strip(" ._") or "Anonymous"
        path = (NOTES_DIR / f"{at:%Y-%m-%d %H-%M} {safe_name} {note_id}.md").resolve()
        if path.parent != NOTES_DIR.resolve():
            return self.reply(400, {"ok": False, "error": "bad name"})
        path.write_text(f"# Note from {name}\n\n{at:%Y-%m-%d %H:%M}\n\n{text}\n", encoding="utf-8")
        _recent.append(now)
        self.log_message("saved %s", path.name)
        return self.reply(200, {"ok": True})


if __name__ == "__main__":
    token()
    print(f"Notes server on http://127.0.0.1:{PORT}, saving to {NOTES_DIR}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
