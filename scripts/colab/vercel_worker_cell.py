#@title ⚡ JEWEL GPU WORKER — Click ▶ (ON) to Connect, ■ (OFF) to Stop { display-mode: "form" }
VERCEL_URL = "https://jewel-puce-ten.vercel.app" #@param {type:"string"}
POLL_SECONDS = 8 #@param {type:"integer"}

"""
Jewel 1-Click ON/OFF Colab L4 Worker:
- Click Play (▶) to turn ON: mounts Drive, loads Colab Secrets, restores cached TRELLIS.2 env,
  connects to Vercel automatically, and processes every uploaded ring immediately.
- Click Stop (■) to turn OFF: cleanly marks Vercel status Offline.
"""
import base64, hashlib, json, os, shutil, subprocess, time
from pathlib import Path
import requests

VERCEL_URL = VERCEL_URL.strip().rstrip("/")
API = f"{VERCEL_URL}/api/colab"

# 0. Check GPU hardware (L4 24GB bfloat16 recommended)
gpu_info = subprocess.run(
    ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
    capture_output=True, text=True,
)
if gpu_info.returncode == 0 and gpu_info.stdout.strip():
    gpu_name = gpu_info.stdout.strip().splitlines()[0]
    print(f"[GPU] Detected: {gpu_name}")
    if "T4" in gpu_name:
        print("[WARN] T4 detected (float16). Switch Runtime -> Change runtime type -> L4 GPU for best FLUX.2 + TRELLIS.2 quality.")
else:
    raise RuntimeError("No NVIDIA GPU detected! Go to Runtime -> Change runtime type -> L4 GPU.")

# 1. Load JEWEL_BRIDGE_TOKEN & HF_TOKEN from Colab Secrets automatically
BRIDGE_TOKEN = os.environ.get("JEWEL_BRIDGE_TOKEN", "").strip()
try:
    from google.colab import userdata
    if not BRIDGE_TOKEN:
        BRIDGE_TOKEN = (userdata.get("JEWEL_BRIDGE_TOKEN") or "").strip()
    hf = (userdata.get("HF_TOKEN") or "").strip()
    if hf:
        Path("/content/.hf_token").write_text(hf, encoding="utf-8")
        os.environ["HF_TOKEN"] = hf
        os.environ["HUGGING_FACE_HUB_TOKEN"] = hf
        print("[AUTH] HF_TOKEN loaded from Colab Secrets.")
except Exception as e:
    print("[AUTH] Colab Secrets note:", e)

assert BRIDGE_TOKEN, "Add JEWEL_BRIDGE_TOKEN in Colab Secrets (key icon on left sidebar) and enable Notebook access."
HEADERS = {"X-Jewel-Token": BRIDGE_TOKEN, "Content-Type": "application/json"}

def post_api(payload, timeout=90):
    r = requests.post(API, headers=HEADERS, json=payload, timeout=timeout)
    if not r.ok:
        raise RuntimeError(f"HTTP {r.status_code} {r.text[:400]}")
    return r.json()

# Notify Vercel immediately that Colab is booting up
try:
    post_api({"action": "heartbeat", "stage": "Colab L4 booting & mounting Google Drive..."}, timeout=20)
except Exception as e:
    print("[WARN] Initial heartbeat failed:", e)

# 2. Mount Google Drive automatically
from google.colab import drive
if not Path("/content/drive/MyDrive").exists():
    print("[DRIVE] Mounting Google Drive...")
    drive.mount("/content/drive")
print("[DRIVE] Google Drive mounted.")

# 3. Restore cached TRELLIS.2 L4 environment from Drive (once per fresh runtime)
ENV_ROOT = Path("/content/jewel-trellis2-env")
TAR_PATH = Path("/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz")

def find_env_dir(root: Path):
    for name in ("python", "python3"):
        direct = root / "bin" / name
        if direct.exists():
            return root, direct
    if root.exists():
        for cand in sorted(root.glob("**/bin/python*")):
            if cand.name in ("python", "python3") and cand.is_file():
                return cand.parent.parent, cand
    return None, None

ENV_DIR, PY_BIN = find_env_dir(ENV_ROOT)
if not PY_BIN:
    assert TAR_PATH.exists(), f"Cached env not found at {TAR_PATH}. Run initial setup once to build Drive cache."
    print("[ENV] Restoring cached TRELLIS.2 L4 environment from Drive (~2 min, once per runtime)...")
    try:
        post_api({"action": "heartbeat", "stage": "Restoring cached TRELLIS.2 L4 env from Drive (~2 min)..."}, timeout=20)
    except Exception:
        pass
    ENV_ROOT.mkdir(parents=True, exist_ok=True)
    subprocess.run(["tar", "-xzf", str(TAR_PATH), "-C", str(ENV_ROOT)], check=True)
    ENV_DIR, PY_BIN = find_env_dir(ENV_ROOT)
    assert PY_BIN, f"Restored archive in {ENV_ROOT} but could not find bin/python inside it."
    print(f"[ENV] TRELLIS.2 environment ready at {ENV_DIR}!")
else:
    print(f"[ENV] Cached TRELLIS.2 environment already active at {ENV_DIR}.")

# 4. Sync latest worker scripts + TRELLIS.2 repo
if not Path("/content/TRELLIS.2").exists():
    print("[SYNC] Cloning TRELLIS.2...")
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

# 5. Announce READY and poll continuously (Stop cell ■ cleanly marks Offline)
post_api({"action": "heartbeat", "stage": "Colab L4 ONLINE — upload any ring on Vercel to start!"}, timeout=20)
print(f"\n✅ JEWEL COLAB L4 IS ON! Connected to {VERCEL_URL}")
print("   Upload any ring on Vercel — processing starts automatically. Click Stop (■) to turn OFF.\n")

try:
    while True:
        try:
            res = post_api({"action": "claim"})
            job = res.get("job")
            if not job:
                time.sleep(max(2, int(POLL_SECONDS)))
                continue

            job_id = job["id"]
            lease_id = job["leaseId"]
            print(f"\n>>> Claimed ring job {job_id} (autoSemimount={job.get('generateOpenSourceSemimount')})")
            work = Path(f"/content/t2_jobs/{job_id}")
            work.mkdir(parents=True, exist_ok=True)
            (work / "original.png").write_bytes(base64.b64decode(job["original"]))
            job_meta = {k: v for k, v in job.items() if k not in ("original", "views")}
            (work / "request.json").write_text(json.dumps(job_meta, indent=2), encoding="utf-8")

            env = os.environ.copy()
            env["PYTHONPATH"] = "/content/TRELLIS.2:/content/jewel-trellis2-tools"
            env["CUDA_HOME"] = str(ENV_DIR)
            env["PATH"] = f"{ENV_DIR}/bin:" + env.get("PATH", "")
            env["LD_LIBRARY_PATH"] = f"{ENV_DIR}/lib:" + env.get("LD_LIBRARY_PATH", "")
            env["U2NET_HOME"] = "/content/drive/MyDrive/Jewel_Trellis2_Cache/rembg"
            env["JEWEL_API_URL"] = API
            env["JEWEL_BRIDGE_TOKEN"] = BRIDGE_TOKEN

            post_api({"action": "progress", "jobId": job_id, "leaseId": lease_id, "stage": "Running FLUX.2 semi-mount + TRELLIS.2 1024 on Colab L4..."})
            proc = subprocess.run(
                [str(PY_BIN), str(TOOLS_DIR / "trellis2_worker.py"), str(work)],
                capture_output=True, text=True, env=env,
            )
            if proc.returncode != 0:
                err = ""
                res_file = work / "result.json"
                if res_file.exists():
                    try:
                        rdata = json.loads(res_file.read_text(encoding="utf-8"))
                        if rdata.get("error"):
                            err = str(rdata["error"])
                    except Exception:
                        pass
                if not err:
                    raw_out = (proc.stderr or proc.stdout or "")
                    lines = [ln.strip() for ln in raw_out.replace("\r", "\n").splitlines() if ln.strip() and "xatlas:" not in ln and "Gathering results" not in ln]
                    tail = "\n".join(lines[-15:])[-1500:]
                    err = f"Worker exited with code {proc.returncode}" + (f": {tail}" if tail else " (likely out of GPU/CPU memory during texture baking)")
                print("Job failed:", err)
                post_api({"action": "failed", "jobId": job_id, "leaseId": lease_id, "error": err[:2000]})
                continue

            result = json.loads((work / "result.json").read_text(encoding="utf-8"))
            glb_file = (work / "metal.glb") if (work / "metal.glb").exists() else (work / "model.glb")
            glb_bytes = glb_file.read_bytes()
            sha = hashlib.sha256(glb_bytes).hexdigest()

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

            done_payload = {
                "action": "complete",
                "jobId": job_id,
                "leaseId": lease_id,
                "sha256": sha,
                "report": result,
            }
            proc_img = work / "processed-0.png"
            if proc_img.exists():
                done_payload["processed"] = base64.b64encode(proc_img.read_bytes()).decode("ascii")
            post_api(done_payload)
            print(f"<<< Completed job {job_id} ({len(glb_bytes)/1e6:.2f} MB GLB uploaded to Vercel!)")
        except KeyboardInterrupt:
            raise
        except Exception as ex:
            print("[POLL WARN]", ex)
            time.sleep(5)
except KeyboardInterrupt:
    print("\n⏹ Stopping Jewel Colab L4 worker...")
finally:
    try:
        post_api({"action": "offline", "stage": "Colab L4 turned OFF by user."}, timeout=10)
        print("🔴 Vercel status set to OFFLINE.")
    except Exception:
        pass
