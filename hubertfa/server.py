"""Loopback only. Run with the adjacent HubertFA Python environment."""
import json
import os
import re
import secrets
import subprocess
import sys
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / 'HubertFA'
sys.path.insert(0, str(ROOT))
from align import align, np

TOKEN = secrets.token_hex(32)
PORT = 19764


@lru_cache(maxsize=1500)
def infer(path, modified, start, length, text):
    pcm = subprocess.check_output([
        'ffmpeg', '-nostdin', '-v', 'error', '-protocol_whitelist', 'file',
        '-ss', str(start / 1000), '-i', path, '-t', str(length / 1000),
        '-ac', '1', '-ar', '44100', '-f', 'f32le', '-'
    ], timeout=12, creationflags=subprocess.CREATE_NO_WINDOW)
    wave = np.frombuffer(pcm, dtype='<f4')
    if wave.size < 13230 or np.max(np.abs(wave)) < 0.001:
        return []
    return align(wave, text, start)


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-RNP-Key')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.reply(200, {})

    def do_POST(self):
        if (self.path != '/line' or self.headers.get('Host') != f'127.0.0.1:{PORT}'
                or not secrets.compare_digest(self.headers.get('X-RNP-Key', '').encode(), TOKEN.encode())):
            return self.reply(403, {})
        try:
            size = int(self.headers['Content-Length'])
            if not 0 < size <= 16384:
                raise ValueError()
            job = json.loads(self.rfile.read(size))
            path, start, length, text = (job[k] for k in ('path','start','length','text'))
            if (not re.fullmatch(r'[a-zA-Z]:[\\/][^:]*\.(?:flac|mp3|wav|m4a|aac|ogg|opus|wma)', path, re.I)
                    or not re.fullmatch(r'[\u3400-\u9fff]{1,120}', text)
                    or type(start) is not int or not 0 <= start <= 86400000
                    or type(length) is not int or not 300 <= length <= 35000):
                raise ValueError()
            result = infer(path, os.stat(path).st_mtime_ns, start, length, text)
        except Exception as error:
            self.log_error('Skipped line: %s', type(error).__name__)
            return self.reply(422, [])
        self.reply(200, result)

    def setup(self):
        super().setup()
        self.connection.settimeout(10)


if __name__ == '__main__':
    with HTTPServer(('127.0.0.1', PORT), Handler) as server:
        (ROOT / 'rnp.key').write_text(TOKEN, 'ascii')
        server.serve_forever()
