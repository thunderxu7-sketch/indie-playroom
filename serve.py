#!/usr/bin/env python3
"""Serve the portable site on loopback. Build it from sibling games on the first run."""
import argparse
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".part": "application/octet-stream", ".pck": "application/octet-stream", ".webp": "image/webp"}

    def translate_path(self, url):
        legacy = self.server.legacy_files.get(unquote(urlsplit(url).path))
        return str(legacy) if legacy else super().translate_path(url)

    def list_directory(self, path):
        self.send_error(404)
        return None


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    dist = HERE / "dist"
    if not (dist / "downloads.json").is_file():
        subprocess.run([sys.executable, str(HERE / "build.py")], check=True)
    with ThreadingHTTPServer((args.host, args.port), partial(Handler, directory=str(dist))) as http:
        http.legacy_files = {}
        catalog = json.loads((HERE / "catalog.json").read_text())
        downloads = json.loads((dist / "downloads.json").read_text())
        for game in catalog:
            project = HERE.parent / game["repo"]
            for item in downloads[game["id"]].values():
                for native in (project / "build").rglob(item["name"]):
                    if native.is_file() and native.stat().st_size == item["size"]:
                        http.legacy_files["/" + native.relative_to(HERE.parent).as_posix()] = native
        print(f"http://{args.host}:{http.server_port}/", flush=True)
        try:
            http.serve_forever()
        except KeyboardInterrupt:
            pass
