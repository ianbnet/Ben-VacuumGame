import http.server
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
# Dev only: the sprite baker (scripts/bake-sprites.js) saves what it bakes through this server.
# Only from this machine, only into sprites/, only pictures and their list.
# Also full-size captures of the board into shots/ (git-ignored), for checking the look.
BAKE_PATH = re.compile(r'^/__bake/(sprites/room-\d{1,2}/[a-z0-9-]+\.(?:webp|json)|shots/[a-z0-9-]+\.png)$')
BAKE_MAX = 8 * 1024 * 1024


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def do_POST(self):
        m = BAKE_PATH.match(self.path)
        local = self.client_address[0] in ('127.0.0.1', '::1', '::ffff:127.0.0.1')
        length = int(self.headers.get('Content-Length') or 0)
        if not m or not local or length <= 0 or length > BAKE_MAX:
            self.send_error(403 if m and not local else 400)
            return
        target = os.path.join(ROOT, m.group(1))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, 'wb') as f:
            f.write(self.rfile.read(length))
        self.send_response(200)
        self.send_header('Content-Type', 'text/plain')
        self.end_headers()
        self.wfile.write(b'saved')


port = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
with http.server.HTTPServer(('', port), NoCacheHandler) as httpd:
    print(f'Serving on port {port}')
    httpd.serve_forever()
