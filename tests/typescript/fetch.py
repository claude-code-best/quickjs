"""Exercise qjs-ts fetch without a network dependency outside loopback."""
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_HEAD(self):
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "/hello")
        elif self.path == "/other":
            self.send_response(307)
            self.send_header("Location", f"http://127.0.0.1:{other.server_port}/check")
        elif self.path == "/check":
            self.send_response(403 if "Authorization" in self.headers else 204)
        elif self.path == "/hello":
            self.send_response(200)
            self.send_header("Set-Cookie", "a=1")
            self.send_header("Set-Cookie", "b=2")
        else:
            self.send_response(404)
        self.end_headers()
        if self.path == "/hello":
            self.wfile.write(b'{"value":42}')

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        self.send_response(201)
        self.send_header("X-Echo", self.headers["X-Test"])
        self.end_headers()
        self.wfile.write(body)


address = ("127.0.0.1", 0)
with ThreadingHTTPServer(address, Handler) as server, ThreadingHTTPServer(address, Handler) as other:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    threading.Thread(target=other.serve_forever, daemon=True).start()
    try:
        subprocess.run([sys.argv[1], Path(__file__).with_suffix(".ts"),
                        f"http://127.0.0.1:{server.server_port}"],
                       env=dict(os.environ, NO_PROXY="127.0.0.1", no_proxy="127.0.0.1"),
                       check=True, timeout=15)
    finally:
        server.shutdown()
        other.shutdown()
