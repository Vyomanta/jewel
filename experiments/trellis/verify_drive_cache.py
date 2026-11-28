import json
from pathlib import Path

cache = Path("/content/drive/MyDrive/RoyalBrilliance_VisionToCAD/trellis_cache")
report = json.loads((cache / "checkpoint_manifest.json").read_text())
assert report["status"] == "checkpoint_cached_and_files_verified"
assert report["repo"] == "microsoft/TRELLIS-image-large"
assert report["revision"] == "25e0d31ffbebe4b5a97464dd851910efc3002d96"
checkpoint = Path(report["checkpoint_path"])
assert (checkpoint / "pipeline.json").is_file()
assert report["files"], "No files recorded in the manifest"
for item in report["files"]:
    path = checkpoint / item["path"]
    assert path.is_file() and path.stat().st_size == item["bytes"], f"Missing/incomplete: {item['path']}"
print(json.dumps({
    "cache_status": report["status"],
    "files_present": len(report["files"]),
    "total_gib": round(sum(item["bytes"] for item in report["files"]) / 2**30, 3),
    "checkpoint_path": str(checkpoint),
    "trellis_inference": "not_run"
}, indent=2))
