"""
MediaDrop 本地热更新与实时调试服务（纯 Python 标准库，零依赖）
用法：
  python tools/dev_server.py
启动后会打印本机局域网地址（例如 http://192.168.1.10:8787）：
  - 在 Android / iOS 壳 App 右上角「设置」中填入该地址
  - 点「同步更新到本地」即可将本地 web/ 热更新写入手机沙盒（离线永久生效，无需再上 GitHub 重编 .ipa）
  - 点「直连实时调试」可一边改代码一边刷新手机立即看效果
"""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from datetime import datetime
import json, socket

ROOT = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / 'web'
PORT = 8787

def get_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('8.8.8.8', 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return '127.0.0.1'

def build_manifest():
    files = []
    for p in sorted(WEB_DIR.rglob('*')):
        if p.is_file():
            files.append(p.relative_to(WEB_DIR).as_posix())
    return {
        'version': datetime.now().strftime('dev-%Y%m%d-%H%M%S'),
        'files': files,
    }

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_DIR), **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()

    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if path == '/manifest.json':
            data = json.dumps(build_manifest(), ensure_ascii=False, indent=2).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()

if __name__ == '__main__':
    ip = get_lan_ip()
    print(f'MediaDrop 热更新/调试服务已启动：')
    print(f'  本机访问：http://127.0.0.1:{PORT}')
    print(f'  手机填写：http://{ip}:{PORT}')
    print(f'  Manifest：http://{ip}:{PORT}/manifest.json')
    ThreadingHTTPServer(('0.0.0.0', PORT), Handler).serve_forever()
