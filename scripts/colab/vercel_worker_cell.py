#@title ⚡ JEWEL GPU WORKER — Click ▶ (ON) to Connect, ■ (OFF) to Stop { display-mode: "form" }
VERCEL_URL = "https://jewel-puce-ten.vercel.app" #@param {type:"string"}
POLL_SECONDS = 5 #@param {type:"integer"}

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
if not shutil.which("nvidia-smi"):
    raise RuntimeError("No NVIDIA GPU attached (you are on CPU runtime)! Click Runtime -> Change runtime type -> L4 GPU -> Save, then click Play (▶) again.")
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

def normalize_env_dir(root: Path):
    # Fix accidental double-nested extraction (/content/jewel-trellis2-env/jewel-trellis2-env)
    nested = root / root.name
    if not (root / "bin" / "python").exists() and (nested / "bin" / "python").exists():
        tmp = root.parent / "_jewel_env_hoist_tmp"
        if tmp.exists():
            shutil.rmtree(tmp)
        shutil.move(str(nested), str(tmp))
        shutil.rmtree(root, ignore_errors=True)
        shutil.move(str(tmp), str(root))
        print(f"[ENV] Fixed nested archive layout -> {root}")
    for name in ("python", "python3"):
        direct = root / "bin" / name
        if direct.exists():
            return root, direct
    if root.exists():
        for cand in sorted(root.glob("**/bin/python*")):
            if cand.name in ("python", "python3") and cand.is_file():
                return cand.parent.parent, cand
    return None, None

ENV_DIR, PY_BIN = normalize_env_dir(ENV_ROOT)
if not PY_BIN:
    assert TAR_PATH.exists(), f"Cached env not found at {TAR_PATH}. Run initial setup once to build Drive cache."
    print("[ENV] Restoring cached TRELLIS.2 L4 environment from Drive (~2 min, once per runtime)...")
    try:
        post_api({"action": "heartbeat", "stage": "Restoring cached TRELLIS.2 L4 env from Drive (~2 min)..."}, timeout=20)
    except Exception:
        pass
    # Archive already contains top-level jewel-trellis2-env/ so extract into /content
    subprocess.run(["tar", "-xzf", str(TAR_PATH), "-C", "/content"], check=True)
    ENV_DIR, PY_BIN = normalize_env_dir(ENV_ROOT)
    assert PY_BIN, f"Restored archive into /content but could not find bin/python under {ENV_ROOT}."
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
    subprocess.run(["git", "-C", str(REPO_DIR), "fetch", "--depth", "1", "origin", "main"], check=False)
    subprocess.run(["git", "-C", str(REPO_DIR), "reset", "--hard", "origin/main"], check=False)
else:
    subprocess.run(["git", "clone", "--depth", "1", "https://github.com/Vyomanta/jewel.git", str(REPO_DIR)], check=True)
TOOLS_DIR.mkdir(parents=True, exist_ok=True)
for fn in ("trellis2_daemon.py", "trellis2_worker.py", "trellis2_conditioning.py"):
    src = REPO_DIR / "scripts/colab" / fn
    if src.exists():
        shutil.copy2(src, TOOLS_DIR / fn)

# 5. Launch Persistent Warm Resident GPU Daemon & stream live stdout/stderr into Colab
env = os.environ.copy()
env["PYTHONPATH"] = f"/content/TRELLIS.2:{TOOLS_DIR}"
env["CUDA_HOME"] = str(ENV_DIR)
env["PATH"] = f"{ENV_DIR}/bin:" + env.get("PATH", "")
env["LD_LIBRARY_PATH"] = f"{ENV_DIR}/lib:" + env.get("LD_LIBRARY_PATH", "")
env["U2NET_HOME"] = "/content/drive/MyDrive/Jewel_Trellis2_Cache/rembg"
env["OPENCV_IO_ENABLE_OPENEXR"] = "1"
env["JEWEL_VERCEL_URL"] = VERCEL_URL
env["JEWEL_BRIDGE_TOKEN"] = BRIDGE_TOKEN
env["JEWEL_POLL_SECONDS"] = str(max(2, int(POLL_SECONDS)))
env["PYTHONUNBUFFERED"] = "1"

print(f"[DAEMON] Launching {PY_BIN} {TOOLS_DIR / 'trellis2_daemon.py'} ...", flush=True)
proc = subprocess.Popen(
    [str(PY_BIN), "-u", str(TOOLS_DIR / "trellis2_daemon.py")],
    env=env,
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    bufsize=1,
)
try:
    assert proc.stdout is not None
    for line in proc.stdout:
        print(line, end="", flush=True)
    rc = proc.wait()
    if rc != 0:
        print(f"\n❌ Daemon exited unexpectedly with code {rc} (see output above).", flush=True)
except KeyboardInterrupt:
    print("\n⏹ Stopping Jewel Warm L4 Daemon...", flush=True)
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except Exception:
        proc.kill()
finally:
    try:
        post_api({"action": "offline", "stage": "Colab L4 turned OFF by user."}, timeout=10)
        print("🔴 Vercel status set to OFFLINE.", flush=True)
    except Exception:
        pass
