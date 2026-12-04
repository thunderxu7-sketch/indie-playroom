"""Verify the actual animation frames used by the site's 24 preview controls (Pillow)."""
import hashlib
import json
import sys
from pathlib import Path
from PIL import Image

site=Path(sys.argv[1])
catalog=json.loads((site/"games.json").read_text())
result=[]
for game in catalog:
    for index,clip in enumerate(game["clips"]):
        src=site/clip
        with Image.open(src) as im:
            loop=im.info.get("loop")
            frames=set()
            duration=0
            for num in range(im.n_frames):
                im.seek(num)
                frames.add(hashlib.sha256(im.convert("RGB").tobytes()).hexdigest())
                duration+=im.info.get("duration",0)
            assert loop==0 and len(frames)>1 and duration>0,clip
            result.append(dict(id=game["id"],path=clip,names=[names[index] for names in game["clipNames"]],
                               frames=im.n_frames,distinct_frames=len(frames),duration_ms=duration,loop=loop,
                               width=im.width,height=im.height,bytes=src.stat().st_size,
                               sha256=hashlib.sha256(src.read_bytes()).hexdigest()))
assert len(result)==24
Path(sys.argv[2]).write_text(json.dumps(result,indent=2,ensure_ascii=False)+"\n")
