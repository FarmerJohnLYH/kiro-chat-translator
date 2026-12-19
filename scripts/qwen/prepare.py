"""Fetch an exact Qwen GGUF and split only the tested bytes for GitHub."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

action, variant, work = sys.argv[1:]
assert variant in ("4b", "8b")
pin = json.loads(Path(__file__).with_name("pins.json").read_text())[variant]
model = pin["model"]
directory = Path(work)
src = directory / "model.gguf"
prefix = f"qwen3-{variant}"
if action == "fetch":
    subprocess.run(["curl", "--proto", "=https", "--proto-redir", "=https",
                    "-fLsS", "--retry", "5", "--retry-all-errors", "--max-time", "900",
                    "-o", str(src), model["url"]], check=True)
assert src.stat().st_size == model["bytes"]
with src.open("rb") as f:
    assert f.read(4) == b"GGUF"
    f.seek(0)
    assert hashlib.file_digest(f, "sha256").hexdigest() == model["sha256"]
if action == "fetch":
    print("Verified", pin["tag"], model["sha256"])
    sys.exit(0)
assert action == "split"
out = directory / "release"
report = json.loads((out / (prefix + "-tests.json")).read_text())
assert report["passed"] and report["model"] == pin["alias"]
assert report["release"]["version"] == "1.6.1" and len(report["cases"]) == 8
assert all(x["passed"] for x in report["cases"])
parts = []
with src.open("rb") as f:
    while f.tell() < model["bytes"]:
        part = out / f"{prefix}-q4_k_m.gguf.part{len(parts)+1:03d}"
        h = hashlib.sha256()
        with part.open("wb") as dst:
            while dst.tell() < 1900000000:
                buf = f.read(min(8388608, 1900000000 - dst.tell()))
                if not buf:
                    break
                dst.write(buf)
                h.update(buf)
        parts.append(dict(name=part.name, bytes=part.stat().st_size, sha256=h.hexdigest()))
combined = hashlib.sha256()
for part in parts:
    with (out / part["name"]).open("rb") as f:
        for buf in iter(lambda: f.read(8388608), b""):
            combined.update(buf)
assert combined.hexdigest() == model["sha256"]
manifest = {"release":"offline-qwen3-v1","model":pin["alias"],"sha256":model["sha256"],"parts":parts}
(out / (prefix + "-manifest.json")).write_text(json.dumps(manifest, indent=2)+"\n")
print(json.dumps(manifest))
