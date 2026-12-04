#!/usr/bin/env python3
"""Record the frozen local builds and verify the pack and site against their inputs."""
import gzip
import hashlib
import html
import re
import json
import subprocess
import zipfile
from pathlib import Path
from build import HERE, only



def sha(file):
    digest = hashlib.sha256()
    with file.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def record(file, root):
    return {"path": file.relative_to(root).as_posix(), "bytes": file.stat().st_size, "sha256": sha(file)}


def inventory(root):
    return [record(f, root) for f in sorted(root.rglob("*"), key=lambda p: p.relative_to(root).as_posix().encode("utf8"))
            if f.is_file() and f.name != ".DS_Store"]


def tree_digest(files):
    lines = "".join(f"{r['sha256']}  {r['bytes']}  {r['path']}\n" for r in files)
    return hashlib.sha256(lines.encode("utf8")).hexdigest()


def verify_zip(archive, files):
    with zipfile.ZipFile(archive) as package:
        expected = {row["path"]: row for row in files}
        actual = [x for x in package.infolist() if not x.is_dir()]
        assert len(actual) == len(expected), (archive, len(actual), len(expected))
        assert set(x.filename for x in actual) == set(expected), archive
        assert "index.html" in expected, archive
        for entry in actual:
            row = expected[entry.filename]
            assert entry.file_size == row["bytes"] and hashlib.sha256(package.read(entry)).hexdigest() == row["sha256"], entry.filename


def verify_hosted_game(source, hosted, site_root, mount):
    shell=(hosted/"index.html").read_text()
    tag=re.search(r'<script src="../../wasm-loader.js" data-assets="([^"]+)"></script>\n',shell)
    assert tag, hosted
    assets=json.loads(html.unescape(tag[1]))
    cleaned=shell[:tag.start()]+shell[tag.end():]
    original=(source/"index.html").read_text()
    if ".persistentPaths" not in original:
        cleaned=cleaned.replace('GODOT_CONFIG.persistentPaths = ['+json.dumps(mount,ensure_ascii=False)+'];\n','',1)
    assert cleaned==original, (hosted,"HTML")
    for name,info in assets.items():
        packed=[]
        for digest in info["parts"]:
            part=(site_root/"files"/(digest+".part")).read_bytes()
            assert part[:4]==b"IPR1" and hashlib.sha256(part).hexdigest()==digest
            packed.append(part[4:])
        data=gzip.decompress(b"".join(packed))
        raw=(source/name).read_bytes()
        if raw.startswith(b"\x1f\x8b"):
            raw=gzip.decompress(raw)
        assert data==raw and len(data)==info["size"], (hosted,name)
    for f in source.iterdir():
        if f.is_file() and f.name not in assets and f.name!="index.html" and not f.name.startswith("."):
            assert sha(f)==sha(hosted/f.name), (hosted,f.name)


def write_manifest():
    catalog = json.loads((HERE / "catalog.json").read_text())
    dist = HERE / "dist"
    versions = {g["version"] for g in json.loads((dist / "games.json").read_text())}
    if len(versions) != 1:
        raise ValueError(f"Expected one release version, got {versions}")
    version = versions.pop()
    site_downloads = json.loads((dist / "downloads.json").read_text())
    games = []
    for entry in sorted(catalog, key=lambda x: x["id"]):
        repo = HERE.parent / entry["repo"]
        status = subprocess.check_output(["git","-C",repo,"status","--porcelain"],text=True)
        if status:
            raise ValueError(f"{repo}: working tree changed; refresh after its release commit")
        revision = subprocess.check_output(["git","-C",repo,"rev-parse","HEAD"],text=True).strip()
        assert f'config/version="{version}"' in (repo/"project.godot").read_text()
        footprint = int(subprocess.check_output(["du","-sk",repo],text=True).split()[0])
        release = repo/"build"/version
        artifacts = {}
        for key, file in [("android",only(release.glob("*.apk"),str(repo))),("mac",only(release.glob("*.zip"),str(repo))),("itch",repo/"build/web-itch.zip")]:
            artifacts[key] = record(file,repo)
            if key in ("android","mac"):
                assert artifacts[key]["sha256"]==site_downloads[entry["id"]][key]["sha256"], (repo,key)
        web = inventory(repo/"build/web")
        verify_zip(repo/"build/web-itch.zip",web)
        verify_hosted_game(repo/"build/web",dist/"play"/entry["id"],dist,entry["mount"])
        games.append(dict(id=entry["id"], title=entry["title"], project=entry["repo"], version=version, commit=revision,
                          du_kib=footprint, artifacts=artifacts, web={"root":"build/web","bytes":sum(f["bytes"] for f in web),
                                                                    "sha256":tree_digest(web),"files":web}))
    site=inventory(dist)
    verify_zip(HERE/"showcase-itch.zip",site)
    result = dict(version=version,hash="SHA-256",tree_hash="Sort file paths by UTF-8 bytes. For each file append lowercase hexadecimal SHA-256, two ASCII spaces, decimal file length, two ASCII spaces, relative path with / separators, LF. SHA-256 of the resulting UTF-8 bytes. No directory entries.",
                  du_method="du -sk PROJECT (1 KiB blocks), including .git, ignored files and local builds, measured at final verification.",
                  games=games,site={"root":"dist","files":len(site),"bytes":sum(f["bytes"] for f in site),"max_file_bytes":max(f["bytes"] for f in site),"tree_sha256":tree_digest(site),"zip":record(HERE/"showcase-itch.zip",HERE)})
    (HERE/f"RELEASE_MANIFEST_{version}.json").write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n")
    return result


if __name__ == "__main__":
    report=write_manifest()
    print(f"{len(report['games'])} clean commits; {report['site']['files']} verified site entries")
