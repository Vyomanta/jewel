"""
Jewel 1-Cell Colab L4 Worker — connects directly to your Vercel deployment.
Paste this into a single cell in Jewelry_Lab_Trellis2_Pro.ipynb (Runtime: L4 GPU).
"""
import base64, hashlib, json, os, shutil, subprocess, time
from pathlib import Path
import requests

# 1. Configure your live Vercel URL and JEWEL_BRIDGE_TOKEN (must match Vercel Env Vars)
VERCEL_URL = "https://jewel-puce-ten.vercel.app".rstrip("/")
BRIDGE_TOKEN = os.environ.get("JEWEL_BRIDGE_TOKEN", "")
if not BRIDGE_TOKEN:
    try:
        from google.colab import userdata
        BRIDGE_TOKEN = (userdata.get("JEWEL_BRIDGE_TOKEN") or "").strip()
    except Exception:
        pass
assert BRIDGE_TOKEN, "Set JEWEL_BRIDGE_TOKEN in Colab Secrets (or paste it above)."

# 2. Mount Google Drive
from google.colab import drive
if not Path("/content/drive/MyDrive").exists():
    drive.mount("/content/drive")

# 3. Load HF_TOKEN from Colab Secrets for gated DINOv3 / FLUX.2
try:
    from google.colab import userdata
    hf = (userdata.get("HF_TOKEN") or "").strip()
    if hf:
        Path("/content/.hf_token").write_text(hf, encoding="utf-8")
        os.environ["HF_TOKEN"] = hf
        os.environ["HUGGING_FACE_HUB_TOKEN"] = hf
        print("HF_TOKEN loaded from Colab Secrets.")
except Exception as e:
    print("Note: HF_TOKEN secret not found:", e)

# 4. Restore cached TRELLIS.2 L4 environment from Drive (once per runtime)
ENV_DIR = Path("/content/jewel-trellis2-env")
TAR_PATH = Path("/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz")
if not (ENV_DIR / "bin/python").exists():
    assert TAR_PATH.exists(), f"Cached env not found at {TAR_PATH}"
    print("Restoring cached TRELLIS.2 environment from Drive (~2-3 min)...")
    ENV_DIR.mkdir(parents=True, exist_ok=True)
    subprocess.run(["tar", "-xzf", str(TAR_PATH), "-C", str(ENV_DIR)], check=True)
    print("TRELLIS.2 environment restored!")

# 5. Sync latest worker scripts + TRELLIS.2 repo
if not Path("/content/TRELLIS.2").exists():
    subprocess.run(["git", "clone", "--depth", "1", "https://github.com/microsoft/TRELLIS.2.git", "/content/TRELLIS.2"], check=True)
TOOLS_DIR = Path("/content/jewel-trellis2-tools")
REPO_DIR = Path("/content/jewel-repo")
if REPO_DIR.exists():
    subprocess.run(["git", "-C", str(REPO_DIR), "pull", "--ff-only"], check=False)
else:
    subprocess.run(["git", "clone", "--depth", "1", "https://github.com/Vyomanta/jewel.git", str(REPO_DIR)], check=True)
TOOLS_DIR.mkdir(parents=True, exist_ok=True)
for fn in ("trellis2_worker.py", "trellis2_conditioning.py"):
    shutil.copy2(REPO_DIR / "scripts/colab" / fn, TOOLS_DIR / fn)

# 6. Poll Vercel continuously and process every uploaded ring automatically
API = f"{VERCEL_URL}/api/colab"
HEADERS = {"X-Jewel-Token": BRIDGE_TOKEN, "Content-Type": "application/json"}

def post_api(payload):
    r = requests.post(API, headers=HEADERS, json=payload, timeout=90)
    if not r.ok:
        raise RuntimeError(f"HTTP {r.status_code} {r.text[:400]}")
    return r.json()

print(f"Connected! Polling {VERCEL_URL} for new ring uploads (Ctrl+C or Stop cell to exit)...")
while True:
    try:
        res = post_api({"action": "claim"})
        job = res.get("job")
        if not job:
            time.sleep(4)
            continue

        job_id = job["id"]
        lease_id = job["leaseId"]
        print(f"\n>>> Claimed job {job_id} (semimount={job.get('generateOpenSourceSemimount')})")
        work = Path(f"/content/t2_jobs/{job_id}")
        work.mkdir(parents=True, exist_ok=True)
        (work / "original.png").write_bytes(base64.b64decode(job["original"]))
        job_meta = {k: v for k, v in job.items() if k not in ("original", "views")}
        (work / "job.json").write_text(json.dumps(job_meta, indent=2), encoding="utf-8")

        env = os.environ.copy()
        env["PYTHONPATH"] = "/content/TRELLIS.2:/content/jewel-trellis2-tools"
        env["CUDA_HOME"] = str(ENV_DIR)
        env["PATH"] = f"{ENV_DIR}/bin:" + env.get("PATH", "")
        env["LD_LIBRARY_PATH"] = f"{ENV_DIR}/lib:" + env.get("LD_LIBRARY_PATH", "")
        env["U2NET_HOME"] = "/content/drive/MyDrive/Jewel_Trellis2_Cache/rembg"

        post_api({"action": "progress", "jobId": job_id, "leaseId": lease_id, "stage": "Running FLUX.2 semi-mount + TRELLIS.2 on Colab L4..."})
        proc = subprocess.run(
            [str(ENV_DIR / "bin/python"), str(TOOLS_DIR / "trellis2_worker.py"), str(work)],
            capture_output=True, text=True, env=env,
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or f"exit {proc.returncode}")[-2000:]
            print("Job failed:", err)
            post_api({"action": "failed", "jobId": job_id, "leaseId": lease_id, "error": err})
            continue

        result = json.loads((work / "result.json").read_text(encoding="utf-8"))
        glb_bytes = (work / "model.glb").read_bytes()
        sha = hashlib.sha256(glb_bytes).hexdigest()

        # Upload GLB in 180KB chunks
        chunk_size = 180_000
        for off in range(0, len(glb_bytes), chunk_size):
            chunk = glb_bytes[off:off + chunk_size]
            post_api({
                "action": "chunk",
                "jobId": job_id,
                "leaseId": lease_id,
                "offset": off,
                "data": base64.b64encode(chunk).decode("ascii"),
            })

        processed_b64 = None
        proc_img = work / "processed-0.png"
        if proc_img.exists():
            processed_b64 = base64.b64encode(proc_img.read_bytes()).decode("ascii")

        done_payload = {
            "action": "complete",
            "jobId": job_id,
            "leaseId": lease_id,
            "sha256": sha,
            "report": result,
        }
        if processed_b64:
            done_payload["processed"] = processed_b64
        post_api(done_payload)
        print(f"<<< Completed job {job_id} ({len(glb_bytes)/1e6:.2f} MB GLB uploaded to Vercel!)")
    except KeyboardInterrupt:
        print("Stopped by user.")
        break
    except Exception as ex:
        print("Poll warning:", ex)
        time.sleep(5)
