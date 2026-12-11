import http.client
import os
import subprocess
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


SITE = Path(__file__).with_name("studio")
ADDRESS = ("127.0.0.1", 18764)
URL = "http://%s:%d/" % ADDRESS
PLUGIN_APP = SITE.parent / "mumusic-dj/pack-dj2/win-unpacked/MuMusic DJ.exe"


class StudioHandler(SimpleHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/abrir-plugins":
            return self.send_error(404)
        if self.headers.get("Origin") != URL.rstrip("/") or self.headers.get("Host") != URL.split("/")[2]:
            return self.send_error(403)
        try:
            subprocess.Popen([str(PLUGIN_APP)], cwd=PLUGIN_APP.parent)
        except OSError:
            return self.send_error(503)
        self.send_response(204)
        self.end_headers()


def open_studio():
    edge = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft/Edge/Application/msedge.exe"
    if edge.exists():
        subprocess.Popen([str(edge), "--app=" + URL])
    else:
        webbrowser.open(URL)


if __name__ == "__main__":
    try:
        server = ThreadingHTTPServer(ADDRESS, partial(StudioHandler, directory=SITE))
    except OSError:
        conn = http.client.HTTPConnection(*ADDRESS, timeout=2)
        conn.request("GET", "/")
        if b"<title>Instinct Studio</title>" not in conn.getresponse().read(8192):
            raise RuntimeError("A porta 18764 esta ocupada por outro programa.")
        open_studio()
    else:
        print("Instinct Studio em", URL, "- feche esta janela para encerrar.")
        open_studio()
        with server:
            server.serve_forever()
