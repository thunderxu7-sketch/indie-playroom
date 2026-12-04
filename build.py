#!/usr/bin/env python3
"""Build a portable, symlink-free edition of the playroom with the Python standard library."""
import argparse
import gzip
import hashlib
import html
import json
import re
import shutil
import struct
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAX_FILE = 25 * 1024 * 1024
BLOCK = 2 * 1024 * 1024


def native_blocks(path):
    """Anchor cuts to compressed ZIP members to share identical engine bytes across games."""
    with zipfile.ZipFile(path) as archive, path.open("rb") as src:
        boundaries = {0, path.stat().st_size}
        for entry in archive.infolist():
            if entry.compress_size < 128 * 1024:
                continue
            src.seek(entry.header_offset + 26)
            name_len, extra_len = struct.unpack("<HH", src.read(4))
            start = entry.header_offset + 30 + name_len + extra_len
            boundaries.update((start, start + entry.compress_size))
        offsets = sorted(boundaries)
        for start, end in zip(offsets, offsets[1:]):
            src.seek(start)
            while start < end:
                data = src.read(min(BLOCK, end - start))
                if not data:
                    raise ValueError(f"Truncated archive: {path}")
                yield start, data
                start += len(data)


def block_id(out, data):
    # Keep static CDNs from treating the first fragment of a gzip stream as a full gzip file.
    data = b"IPR1" + data
    digest = hashlib.sha256(data).hexdigest()
    target = out / "files" / (digest + ".part")
    if not target.exists():
        target.write_bytes(data)
    return digest


def member_start(path, entry):
    with path.open("rb") as stream:
        stream.seek(entry.header_offset + 26)
        name_len, extra_len = struct.unpack("<HH", stream.read(4))
    return entry.header_offset + 30 + name_len + extra_len


def engine_delta(base, data):
    """Reference 8 KiB segments that occur in the same signed Mach-O's DEFLATE stream."""
    width = len(base)
    bits = int.from_bytes(base, "little")
    # ZIP member boundaries align the gross offset. A different signature changes
    # nearby DEFLATE code lengths and can shift subsequent identical bits.
    variants = [base] + [(bits >> shift).to_bytes(width, "little") for shift in range(1, 8)]
    patch = bytearray()
    for pos in range(0, len(data), 8192):
        chunk = data[pos:pos + 8192]
        found = False
        for shift, variant in enumerate(variants):
            offset = variant.find(chunk[:24], max(0, pos - 4096), pos + 4096 + 24)
            if offset >= 0 and variant.startswith(chunk, offset):
                patch += struct.pack("<BII", 1, len(chunk), offset * 8 + shift)
                found = True
                break
        if not found:
            patch += struct.pack("<BI", 0, len(chunk)) + chunk
    return patch if len(patch) < len(data) * 0.9 else None


def collect_native(out, file, engine_reference):
    digest = hashlib.sha256()
    chunks = []
    binary_start, binary_end = 0, 0
    if file.suffix == ".zip":
        with zipfile.ZipFile(file) as archive:
            executable = max((x for x in archive.infolist() if "/Contents/MacOS/" in x.filename),
                             key=lambda x: x.compress_size)
        binary_start = member_start(file, executable)
        binary_end = binary_start + executable.compress_size
    seed_reference = not engine_reference
    for offset, data in native_blocks(file):
        digest.update(data)
        if binary_start <= offset < binary_end:
            member_offset = offset - binary_start
            if seed_reference:
                key = block_id(out, data)
                engine_reference[member_offset] = (key, data)
                chunks.append(key)
                continue
            if member_offset in engine_reference:
                key, base = engine_reference[member_offset]
                if base == data:
                    chunks.append(key)
                    continue
                patch = engine_delta(base, data)
                if patch is not None:
                    chunks.append(dict(base=key, patch=block_id(out, patch), length=len(data)))
                    continue
        chunks.append(block_id(out, data))
    return dict(name=file.name, size=file.stat().st_size, sha256=digest.hexdigest(), chunks=chunks)


def only(files, label):
    found = list(files)
    if len(found) != 1:
        raise ValueError(f"{label}: expected one current release, found {found}")
    return found[0]


def copy_web(source, target, out, compressed, mount):
    shutil.copytree(source, target, ignore=shutil.ignore_patterns(".*", "*.map"))
    assets = {}
    wasm = only(target.glob("*.wasm*"), str(source))
    for asset in (wasm, target / "index.pck"):
        data = asset.read_bytes()
        if data.startswith(b"\x1f\x8b"):
            data = gzip.decompress(data)
        digest = hashlib.sha256(data).hexdigest()
        if digest not in compressed:
            packed = gzip.compress(data, compresslevel=6, mtime=0)
            compressed[digest] = [block_id(out, packed[start:start + BLOCK])
                                  for start in range(0, len(packed), BLOCK)]
        assets[asset.name] = dict(size=len(data), parts=compressed[digest],
                                  type="application/wasm" if asset == wasm else "application/octet-stream")
        asset.unlink()
    shell_file = target / "index.html"
    shell = shell_file.read_text()
    # Older default shells mounted /userfs; select the actual game's save directory.
    existing = re.search(r"(?:GODOT_CONFIG|config)\.persistentPaths\s*=\s*\[([^\]]+)\]", shell)
    if existing:
        if existing[1].strip().strip("\"'") != mount:
            raise ValueError(f"{source}: mount differs from {mount}: {existing[1]}")
    else:
        marker = re.search(r"(?m)^.*?= new Engine\((GODOT_CONFIG|config)\);", shell)
        if not marker:
            raise ValueError(f"Cannot set an independent save mount in {shell_file}")
        shell = shell[:marker.start()] + marker[1] + ".persistentPaths = [" + json.dumps(mount,ensure_ascii=False) + "];\n" + shell[marker.start():]
    pos = re.search(r"<script\b", shell, re.I)
    if not pos:
        raise ValueError(f"No script entry in {shell_file}")
    settings = html.escape(json.dumps(assets,separators=(",",":")), quote=True)
    tag = f'<script src="../../wasm-loader.js" data-assets="{settings}"></script>\n'
    shell_file.write_text(shell[:pos.start()] + tag + shell[pos.start():])


def legacy_page(path, location):
    # Keep bookmarks served by the previous local edition working under any prefix.
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('<!doctype html><meta charset="utf-8"><title>Indie Playroom</title>'
                    + '<meta http-equiv="refresh" content="0;url=' + location + '">'
                    + '<a href="' + location + '">继续试玩 · Continue</a>')


def assemble(games, out):
    (out / "files").mkdir()
    for name in ("index.html", "style.css", "app.js", "wasm-loader.js", "download.html", "download.js"):
        shutil.copy2(HERE / name, out / name)
    catalog = json.loads((HERE / "catalog.json").read_text())
    legacy_page(out / "showcase/index.html", "../index.html")
    files = {}
    compressed, engine_reference = {}, {}
    for game in catalog:
        gid = game["id"]
        project = games / game.pop("repo")
        build = project / "build"
        store = project / "docs/store"
        art = out / "media" / gid
        if not (store / ".gdignore").is_file():
            raise ValueError(f"{project}: missing store exclusion")
        art.mkdir(parents=True)
        game["version"] = re.search('^config/version="([^"]+)"', (project / "project.godot").read_text(), re.M)[1]
        game["web"] = f"play/{gid}/index.html"
        game["itch"] = f"https://github.com/thunderxu7-sketch/indie-playroom/releases/download/v{game['version']}/{gid}-itch.zip"
        copy_web(build / "web", out / "play" / gid, out, compressed, game["mount"])
        legacy_page(out / project.name / "build/web/index.html", "../../../" + game["web"])
        game["icon"] = f"media/{gid}/icon.png"
        poster = game.pop("poster")
        cover = only((store / "screenshots").glob(poster + "*"), f"{project}: store poster")
        game["cover"] = f"media/{gid}/screen{cover.suffix.lower()}"
        shutil.copyfile(store / "icon_512.png", out / game["icon"])
        shutil.copyfile(cover, out / game["cover"])
        clips = sorted(p for p in (store / "clips").iterdir() if p.suffix.lower() in (".gif", ".webp"))
        if len(clips) != 3:
            raise ValueError(f"{project}: expected three clips")
        game["clips"] = []
        for clip in clips:
            if not 0 < clip.stat().st_size <= 3_000_000:
                raise ValueError(f"Invalid clip size: {clip}")
            shutil.copy2(clip, art / clip.name)
            game["clips"].append(f"media/{gid}/{clip.name}")
        apk = only((p for p in build.rglob("*.apk") if game["version"] in p.name), project.name)
        mac = only((p for p in build.rglob("*.zip") if game["version"] in p.name and "itch" not in p.name.lower()), project.name)
        files[gid] = {key: collect_native(out, p, engine_reference) for key, p in (("android", apk), ("mac", mac))}
    (out / "games.json").write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")))
    (out / "downloads.json").write_text(json.dumps(files, separators=(",", ":")))
    (out / ".nojekyll").touch()
    assets = [p for p in out.rglob("*") if p.is_file()]
    largest = max(assets, key=lambda p: p.stat().st_size)
    total = sum(p.stat().st_size for p in assets)
    if largest.stat().st_size > MAX_FILE or len(assets) > 1000 or total > 500_000_000 or any(len(str(p.relative_to(out))) > 240 for p in assets):
        raise ValueError(f"Static hosting budget exceeded: {total} bytes / {len(assets)} files / largest {largest}")
    print(f"{len(catalog)} games, {len(assets)} files, {total:,} bytes, largest {largest.stat().st_size:,} bytes")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--games", type=Path, default=HERE.parent)
    cli.add_argument("--out", type=Path, default=HERE / "dist")
    cli.add_argument("--zip", action="store_true", help="also produce a root-entry HTML5 archive for itch.io")
    args = cli.parse_args()
    target = args.out.resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and (not target.is_dir() or not (target / "downloads.json").is_file()):
        cli.error(f"Refusing to replace unrelated output: {target}")
    with tempfile.TemporaryDirectory(prefix=".playroom-", dir=target.parent) as tmp:
        staged = Path(tmp) / "site"
        staged.mkdir()
        assemble(args.games.resolve(), staged)
        backup = Path(tmp) / "previous"
        if target.exists():
            target.rename(backup)
        try:
            staged.rename(target)
        except OSError:
            if backup.exists():
                backup.rename(target)
            raise
    if args.zip:
        final = target.parent / "showcase-itch.zip"
        with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
            archive = Path(tmp) / "bundle.zip"
            with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
                for f in sorted(target.rglob("*")):
                    if f.is_file():
                        item = zipfile.ZipInfo(f.relative_to(target).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
                        item.external_attr = 0o100644 << 16
                        z.writestr(item, f.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
            with zipfile.ZipFile(archive) as z:
                if "index.html" not in z.namelist() or z.testzip():
                    raise ValueError("Invalid itch.io bundle")
            archive.replace(final)
        print(f"{final}: {final.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
