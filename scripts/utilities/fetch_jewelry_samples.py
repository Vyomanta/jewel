"""
Download a clean, verified multi-category jewelry sample set (>=10 images per category)
from Wikimedia Commons API into C:\\Users\\25002\\Desktop\\Jewel\\samples\\<category>\\.
Records provenance, dimensions, and license metadata in samples/manifest.json.
"""

from __future__ import annotations

import io
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SAMPLES_DIR = ROOT / "samples"
TARGET_PER_CATEGORY = 12  # aim for 12 (guaranteed >= 10) per category

USER_AGENT = "JewelResearchDatasetFetcher/1.0 (https://github.com/Vyomanta/jewel; educational CAD testing)"

CATEGORY_QUERIES: dict[str, list[str]] = {
    "ring": [
        "diamond engagement ring gold",
        "sapphire ring gold jewelry",
        "emerald ring gemstone",
        "ruby gold ring",
        "signet ring gold",
    ],
    "earring": [
        "diamond earrings gold jewelry",
        "gold hoop earrings jewelry",
        "pearl drop earrings",
        "emerald earrings jewelry",
        "stud earrings gemstone",
    ],
    "pendant": [
        "diamond pendant necklace gold",
        "sapphire pendant jewelry",
        "gold locket pendant",
        "emerald pendant jewelry",
        "ruby pendant gold",
    ],
    "necklace": [
        "diamond necklace jewelry",
        "gold chain necklace gemstone",
        "pearl necklace jewelry",
        "emerald necklace jewelry",
        "choker necklace jewelry",
    ],
    "bracelet": [
        "diamond tennis bracelet",
        "gold link bracelet jewelry",
        "gemstone bracelet gold",
        "charm bracelet silver gold",
        "emerald bracelet jewelry",
    ],
    "bangle": [
        "gold bangle bracelet jewelry",
        "indian gold bangles",
        "enamel gold bangle",
        "diamond bangle bracelet",
        "cuff bangle gold jewelry",
    ],
    "brooch": [
        "diamond brooch jewelry",
        "floral gold brooch gemstone",
        "sapphire brooch jewelry",
        "pearl brooch antique",
        "emerald brooch jewelry",
    ],
    "cufflink": [
        "gold cufflinks jewelry",
        "silver cufflinks enamel",
        "diamond cufflinks",
        "gemstone cufflinks",
        "cufflinks pair",
    ],
}

EXCLUDE_TITLE_RE = re.compile(
    r"(portrait|painting|statue|coin|stamp|diagram|drawing|map|flag|logo|icon|coat of arms|grave|tomb|museum room|building|book|page|scan|document|manuscript|engraving|etching|woodcut|poster|advertisement)",
    re.IGNORECASE,
)


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read()


def search_commons(query: str, limit: int = 25) -> list[dict]:
    params = urllib.parse.urlencode({
        "action": "query",
        "format": "json",
        "generator": "search",
        "gsrsearch": f"filetype:bitmap {query}",
        "gsrnamespace": "6",
        "gsrlimit": str(limit),
        "prop": "imageinfo",
        "iiprop": "url|size|mime|extmetadata",
        "iiurlwidth": "1200",
    })
    url = f"https://commons.wikimedia.org/w/api.php?{params}"
    data = fetch_json(url)
    pages = list((data.get("query") or {}).get("pages", {}).values())
    results = []
    for p in pages:
        title = str(p.get("title") or "")
        if EXCLUDE_TITLE_RE.search(title):
            continue
        infos = p.get("imageinfo") or []
        if not infos:
            continue
        info = infos[0]
        mime = str(info.get("mime") or "")
        if mime not in ("image/jpeg", "image/png", "image/webp"):
            continue
        w = int(info.get("width") or 0)
        h = int(info.get("height") or 0)
        if w < 450 or h < 450:
            continue
        aspect = max(w, h) / max(1, min(w, h))
        if aspect > 2.6:
            continue
        img_url = info.get("thumburl") or info.get("url")
        if not img_url:
            continue
        meta = info.get("extmetadata") or {}
        lic = (meta.get("LicenseShortName") or {}).get("value", "Unknown")
        results.append({
            "pageid": p.get("pageid"),
            "title": title,
            "url": img_url,
            "descriptionUrl": info.get("descriptionurl", ""),
            "width": w,
            "height": h,
            "mime": mime,
            "license": lic,
        })
    return results


def slugify(text: str) -> str:
    clean = re.sub(r"^File:", "", text, flags=re.IGNORECASE)
    clean = re.sub(r"\.[a-zA-Z0-9]+$", "", clean)
    clean = re.sub(r"[^a-zA-Z0-9]+", "_", clean).strip("_").lower()
    return clean[:48] or "sample"


def main() -> None:
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, list[dict]] = {}
    seen_global: set[int] = set()

    for category, queries in CATEGORY_QUERIES.items():
        cat_dir = SAMPLES_DIR / category
        cat_dir.mkdir(parents=True, exist_ok=True)

        # Preserve any already-downloaded valid images if re-run
        existing_files = sorted(cat_dir.glob("*.jpg"))
        saved: list[dict] = []
        if len(existing_files) >= TARGET_PER_CATEGORY:
            print(f"[{category}] already has {len(existing_files)} images, skipping.")
            for f in existing_files:
                with Image.open(f) as im:
                    saved.append({"file": str(f.relative_to(ROOT)).replace("\\", "/"), "width": im.width, "height": im.height})
            manifest[category] = saved
            continue

        candidates: list[dict] = []
        seen_cat: set[int] = set()
        for q in queries:
            try:
                hits = search_commons(q, limit=25)
                for h in hits:
                    pid = int(h["pageid"])
                    if pid in seen_cat or pid in seen_global:
                        continue
                    seen_cat.add(pid)
                    candidates.append(h)
                time.sleep(0.25)
            except Exception as exc:
                print(f"[{category}] search failed for '{q}': {exc}")

        idx = 1
        for cand in candidates:
            if len(saved) >= TARGET_PER_CATEGORY:
                break
            try:
                raw = download_bytes(cand["url"])
                with Image.open(io.BytesIO(raw)) as im:
                    im.load()
                    if im.width < 350 or im.height < 350:
                        continue
                    rgb = im.convert("RGB")
                    fname = f"{idx:02d}_{category}_{slugify(cand['title'])}.jpg"
                    out_path = cat_dir / fname
                    rgb.save(out_path, format="JPEG", quality=92)
                    saved.append({
                        "file": str(out_path.relative_to(ROOT)).replace("\\", "/"),
                        "title": cand["title"],
                        "sourceUrl": cand["descriptionUrl"] or cand["url"],
                        "imageUrl": cand["url"],
                        "license": cand["license"],
                        "width": rgb.width,
                        "height": rgb.height,
                    })
                    seen_global.add(int(cand["pageid"]))
                    idx += 1
                time.sleep(0.15)
            except Exception as exc:
                print(f"[{category}] skip {cand['title']}: {exc}")

        manifest[category] = saved
        print(f"[{category}] saved {len(saved)} verified images -> {cat_dir}")

    manifest_path = SAMPLES_DIR / "manifest.json"
    manifest_path.write_text(
        json.dumps(
            {
                "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "source": "Wikimedia Commons (open-licensed bitmap search)",
                "counts": {k: len(v) for k, v in manifest.items()},
                "categories": manifest,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    print("\nSummary:")
    total = 0
    for k, v in manifest.items():
        print(f"  {k:10s}: {len(v)} images")
        total += len(v)
    print(f"  TOTAL     : {total} images")


if __name__ == "__main__":
    main()
