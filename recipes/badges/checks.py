"""Same route as checks.mjs, served with only the Python standard library."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from os import environ
from pathlib import Path


BUILD = Path(__file__).with_name("build.json").read_bytes()


class Checks(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/checks/latest":
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(BUILD)))
        self.end_headers()
        self.wfile.write(BUILD)


if __name__ == "__main__":
    with ThreadingHTTPServer((environ["HOST"], int(environ["PORT"])), Checks) as server:
        server.serve_forever()
