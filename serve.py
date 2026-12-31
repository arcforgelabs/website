"""Local dev server with clean URL support.

Serves from dist/ directory.
Maps /book → book.html, /contact → contact.html, etc.
Mimics Caddy's try_files {path}.html behaviour.
"""

import http.server
import json
import os
import sys
from urllib.parse import urlparse

import form_intake


DIST_DIR = "dist"


class CleanURLHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIST_DIR, **kwargs)

    def _rewrite_clean_url(self):
        # Strip query string for file lookup
        path = self.path.split("?")[0]

        # Try the path as-is first (static files, /)
        if os.path.isfile(self.translate_path(path)):
            return

        # Try appending .html (clean URL → file)
        html_path = path.rstrip("/") + ".html"
        if os.path.isfile(self.translate_path(html_path)):
            self.path = html_path

    def _redirect_login(self):
        if urlparse(self.path).path not in ("/login", "/signin", "/sign-in"):
            return False
        self.send_response(302)
        self.send_header("Location", "https://platform.arcforge.au/")
        self.send_header("Content-Length", "0")
        self.end_headers()
        return True

    def do_GET(self):
        if self._redirect_login():
            return
        if self._handle_api():
            return
        self._rewrite_clean_url()
        return super().do_GET()

    def do_HEAD(self):
        if self._redirect_login():
            return
        if self._handle_api(head_only=True):
            return
        self._rewrite_clean_url()
        return super().do_HEAD()

    def do_POST(self):
        parsed = urlparse(self.path)
        spec = form_intake.FORMS_BY_PATH.get(parsed.path)
        if spec:
            length = int(self.headers.get("Content-Length") or 0)
            try:
                form_intake.handle(spec, self.rfile.read(length), self.headers.get("Content-Type", ""),
                                   self.client_address[0], self.headers.get("User-Agent", ""))
            except form_intake.FormError as exc:
                self._send_json({"detail": str(exc)}, status=exc.status)
                return
            self._send_json({"ok": True})
            return
        self.send_error(404)

    def _handle_api(self, head_only: bool = False) -> bool:
        parsed = urlparse(self.path)

        if parsed.path == "/api/health":
            return self._send_json({"status": "ok"}, head_only=head_only)

        return False

    def _send_json(self, payload, status: int = 200, head_only: bool = False) -> bool:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if not head_only:
            self.wfile.write(body)
        return True

    def send_error(self, code, message=None, explain=None):
        if code == 404:
            page_path = os.path.join(DIST_DIR, "404.html")
            if os.path.isfile(page_path):
                with open(page_path, "rb") as f:
                    body = f.read()
                self.send_response(404, message)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)
                return
        super().send_error(code, message, explain)

    def log_message(self, format, *args):
        # Quieter logging — skip 200s for assets
        if len(args) >= 2 and str(args[1]) == "200" and "/assets/" in str(args[0]):
            return
        super().log_message(format, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000

    if not os.path.isdir(DIST_DIR):
        print(f"Error: {DIST_DIR}/ not found. Run 'python3 build.py' first.")
        sys.exit(1)

    server = http.server.HTTPServer(("", port), CleanURLHandler)
    print(f"  Serving {DIST_DIR}/ on http://localhost:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
