"""
Persistent Warm Resident GPU Worker for Jewel (Colab Pro L4).

Keeps FLUX.2-klein-4B, TRELLIS.2-4B, and rembg warm in memory across uploads,
swapping only the active model onto GPU (~2s) instead of cold-reloading 24 GB
from disk on every job. Uploads GLB chunks with 6-way parallelism (~4-6s) and
isolates o_voxel.postprocess.to_glb in a crash-safe subprocess with automatic
trimesh fallback.
"""

from __future__ import annotations

import base64
import concurrent.futures
import gc
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import traceback
import urllib.request
from pathlib import Path
from typing import Any

from PIL import Image

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))
if "/content/TRELLIS.2" not in sys.path:
    sys.path.insert(0, "/content/TRELLIS.2")

from trellis2_conditioning import (  # noqa: E402
    center_pad_rgba,
    crop_primary_item,
    rescue_blurry_ring_alpha,
    select_trellis2_pipeline_type,
    strip_bottom_drop_shadow,
    validate_jewelry_mesh_integrity,
)

# --- Environment config passed by the thin Colab launcher ---
VERCEL_URL = os.environ.get("JEWEL_VERCEL_URL", "https://jewel-puce-ten.vercel.app").rstrip("/")
API = f"{VERCEL_URL}/api/colab"
BRIDGE_TOKEN = os.environ.get("JEWEL_BRIDGE_TOKEN", "").strip()
POLL_SECONDS = max(2, int(os.environ.get("JEWEL_POLL_SECONDS", "5")))


def post_api(payload: dict[str, Any], timeout: int = 120) -> dict[str, Any]:
    req = urllib.request.Request(
        API,
        data=json.dumps(payload).encode("utf-8"),
        headers={"X-Jewel-Token": BRIDGE_TOKEN, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


class WarmModelPool:
    """Holds FLUX.2, TRELLIS.2, and rembg warm in host RAM and swaps onto GPU on demand."""

    def __init__(self) -> None:
        self.flux_pipes: dict[str, Any] = {}
        self.trellis_pipe: Any = None
        self.rembg_session: Any = None
        self.active_gpu_model: str | None = None

    def _free_gpu(self) -> None:
        import torch

        if self.trellis_pipe is not None and self.active_gpu_model == "trellis2":
            try:
                self.trellis_pipe.cpu()
            except Exception:
                pass
        for mid, pipe in self.flux_pipes.items():
            if self.active_gpu_model == f"flux:{mid}":
                try:
                    pipe.to("cpu")
                except Exception:
                    pass
        self.active_gpu_model = None
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    def get_rembg_session(self) -> Any:
        if self.rembg_session is None:
            from rembg import new_session
            self.rembg_session = new_session("u2net")
        return self.rembg_session

    def prepare_clean_rgba(self, original: Image.Image) -> Image.Image:
        from rembg import remove

        rgb = original.convert("RGB")
        rgb.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        cutout = remove(rgb, session=self.get_rembg_session())
        cutout = rescue_blurry_ring_alpha(rgb, cutout)
        cutout = strip_bottom_drop_shadow(cutout)
        return center_pad_rgba(cutout, target_size=1024, margin_ratio=0.08)

    def get_flux(self, model_id: str, save_stage) -> Any:
        import torch
        from diffusers import Flux2KleinPipeline

        self._free_gpu()
        if model_id not in self.flux_pipes:
            # Keep at most 1 cached FLUX model in RAM to stay well under Colab RAM limits
            if len(self.flux_pipes) >= 1:
                self.flux_pipes.clear()
                gc.collect()
            save_stage(f"Loading {model_id} into warm cache (one-time)...")
            major, _ = torch.cuda.get_device_capability(0)
            flux_dtype = torch.bfloat16 if major >= 8 else torch.float16
            pipe = Flux2KleinPipeline.from_pretrained(model_id, torch_dtype=flux_dtype)
            pipe.enable_model_cpu_offload()
            self.flux_pipes[model_id] = pipe
        self.active_gpu_model = f"flux:{model_id}"
        return self.flux_pipes[model_id]

    def get_trellis2(self, model_id: str, save_stage) -> Any:
        import torch
        from huggingface_hub import snapshot_download
        import trellis2.pipelines.rembg as _t2_rembg
        from trellis2.pipelines import Trellis2ImageTo3DPipeline

        self._free_gpu()
        if self.trellis_pipe is None:
            save_stage("Loading microsoft/TRELLIS.2-4B into warm cache (one-time)...")
            local_ckpt = Path("/content/TRELLIS.2-4B")
            verified_marker = local_ckpt / ".verified"
            if not verified_marker.is_file():
                shutil.rmtree(local_ckpt, ignore_errors=True)
                snapshot_download(repo_id=model_id, local_dir=str(local_ckpt), cache_dir="/content/hf-cache/hub")
                verified_marker.write_text(model_id, encoding="utf-8")

            class _NoOpRembg:
                def __init__(self, *args, **kwargs): pass
                def to(self, *args, **kwargs): return self
                def cuda(self, *args, **kwargs): return self
                def cpu(self, *args, **kwargs): return self
                def __call__(self, img): return img

            for _attr in list(vars(_t2_rembg)):
                if isinstance(getattr(_t2_rembg, _attr), type):
                    setattr(_t2_rembg, _attr, _NoOpRembg)

            try:
                from transformers import DINOv3ViTModel
                if not hasattr(DINOv3ViTModel, "layer"):
                    def _dinov3_layer(self_m):
                        if hasattr(self_m, "layers"): return self_m.layers
                        if hasattr(self_m, "model") and hasattr(self_m.model, "layer"): return self_m.model.layer
                        if hasattr(self_m, "encoder") and hasattr(self_m.encoder, "layer"): return self_m.encoder.layer
                        raise AttributeError("Cannot locate DINOv3ViTModel layers")
                    DINOv3ViTModel.layer = property(_dinov3_layer)
            except Exception:
                pass

            self.trellis_pipe = Trellis2ImageTo3DPipeline.from_pretrained(str(local_ckpt))

        self.trellis_pipe.cuda()
        self.active_gpu_model = "trellis2"
        return self.trellis_pipe

    def offload_all(self) -> None:
        self._free_gpu()


def run_flux_edit(
    pool: WarmModelPool,
    original: Image.Image,
    prompt: str,
    model_id: str,
    seed: int,
    save_stage,
) -> Image.Image:
    import numpy as np
    import torch

    arr_rgb = np.asarray(original.convert("RGB"), dtype=np.float32)
    h_bg, w_bg = arr_rgb.shape[:2]
    patch = max(8, min(h_bg, w_bg) // 18)
    corners = np.concatenate([
        arr_rgb[:patch, :patch].reshape(-1, 3),
        arr_rgb[:patch, -patch:].reshape(-1, 3),
        arr_rgb[-patch:, :patch].reshape(-1, 3),
        arr_rgb[-patch:, -patch:].reshape(-1, 3),
    ], axis=0)
    corner_lum = float(np.mean(0.299 * corners[:, 0] + 0.587 * corners[:, 1] + 0.114 * corners[:, 2]))
    corner_std = float(np.std(corners))
    if corner_lum < 55.0 and corner_std < 30.0:
        rgb_in = original.convert("RGB")
        rgb_in.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
    else:
        clean_rgba = pool.prepare_clean_rgba(original)
        white_bg = Image.new("RGB", clean_rgba.size, (255, 255, 255))
        white_bg.paste(clean_rgba, mask=clean_rgba.getchannel("A"))
        rgb_in = white_bg

    w = max(512, (rgb_in.width // 16) * 16)
    h = max(512, (rgb_in.height // 16) * 16)
    if (w, h) != rgb_in.size:
        rgb_in = rgb_in.resize((w, h), Image.Resampling.LANCZOS)

    is_base = "base" in model_id.lower()
    steps = 28 if is_base else 4
    guidance = 4.0 if is_base else 1.0

    pipe = pool.get_flux(model_id, save_stage)
    save_stage(f"Running warm {model_id.split('/')[-1]} ({steps} steps)...")
    generator = torch.Generator(device="cuda").manual_seed(int(seed))
    with torch.inference_mode():
        edited = pipe(
            prompt=prompt,
            image=rgb_in,
            height=h,
            width=w,
            num_inference_steps=steps,
            guidance_scale=guidance,
            generator=generator,
        ).images[0]
    return edited


def bake_glb_isolated(mesh: Any, work_dir: Path, glb_path: Path, dec_target: int, tex_size: int, save_stage) -> str:
    import torch

    raw_verts_np = mesh.vertices.detach().cpu().numpy()
    raw_faces_np = mesh.faces.detach().cpu().numpy()
    bake_pt = work_dir / "_bake_input.pt"
    torch.save(
        {
            "vertices": mesh.vertices.detach().cpu(),
            "faces": mesh.faces.detach().cpu(),
            "attrs": mesh.attrs.detach().cpu(),
            "coords": mesh.coords.detach().cpu(),
            "layout": mesh.layout,
            "voxel_size": mesh.voxel_size,
        },
        str(bake_pt),
    )

    bake_script = (
        "import sys, torch, o_voxel\n"
        "d = torch.load(sys.argv[1], map_location='cpu', weights_only=False)\n"
        "dev = 'cuda' if torch.cuda.is_available() else 'cpu'\n"
        "glb = o_voxel.postprocess.to_glb(\n"
        "    vertices=d['vertices'].to(dev), faces=d['faces'].to(dev),\n"
        "    attr_volume=d['attrs'].to(dev), coords=d['coords'].to(dev),\n"
        "    attr_layout=d['layout'], voxel_size=d['voxel_size'],\n"
        "    aabb=[[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]],\n"
        "    decimation_target=int(sys.argv[3]), texture_size=int(sys.argv[4]),\n"
        "    remesh=(sys.argv[5] == '1'), remesh_band=1, remesh_project=0, verbose=False,\n"
        ")\n"
        "glb.export(sys.argv[2])\n"
    )

    def _run(d_target: int, t_size: int, use_remesh: bool) -> int:
        try:
            p = subprocess.run(
                [sys.executable, "-c", bake_script, str(bake_pt), str(glb_path), str(d_target), str(t_size), "1" if use_remesh else "0"],
                capture_output=True,
                timeout=180,
            )
            return int(p.returncode)
        except subprocess.TimeoutExpired:
            return -99

    fallback_used = ""
    rc = _run(dec_target, tex_size, True)
    if rc != 0 or not glb_path.is_file() or glb_path.stat().st_size < 1000:
        save_stage(f"PBR bake retry at 40k/512 (rc={rc})...")
        rc = _run(min(dec_target, 40000), 512, False)
        fallback_used = f"lighter_40k_512_after_{rc}"

    if rc != 0 or not glb_path.is_file() or glb_path.stat().st_size < 1000:
        save_stage(f"Exporting clean trimesh GLB fallback (rc={rc})...")
        import trimesh
        tm = trimesh.Trimesh(vertices=raw_verts_np, faces=raw_faces_np, process=True)
        tm.export(str(glb_path))
        fallback_used = f"trimesh_direct_after_{rc}"

    bake_pt.unlink(missing_ok=True)
    return fallback_used


def upload_glb_parallel(job_id: str, lease_id: str, glb_bytes: bytes) -> None:
    chunk_size = 240_000
    chunks = [
        (off, base64.b64encode(glb_bytes[off:off + chunk_size]).decode("ascii"))
        for off in range(0, len(glb_bytes), chunk_size)
    ]

    def _send(item: tuple[int, str]) -> None:
        off, b64 = item
        post_api({
            "action": "chunk",
            "jobId": job_id,
            "leaseId": lease_id,
            "offset": off,
            "data": b64,
        }, timeout=90)

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        list(ex.map(_send, chunks))


def process_job(pool: WarmModelPool, job: dict[str, Any]) -> None:
    import torch

    job_id = str(job["id"])
    lease_id = str(job["leaseId"])
    work = Path(f"/content/t2_jobs/{job_id}")
    work.mkdir(parents=True, exist_ok=True)
    t_job = time.perf_counter()

    def save_stage(msg: str) -> None:
        print(f"  [{job_id[:8]}] {msg}", flush=True)
        try:
            post_api({"action": "progress", "jobId": job_id, "leaseId": lease_id, "stage": msg[:195]}, timeout=25)
        except Exception:
            pass

    (work / "original.png").write_bytes(base64.b64decode(job["original"]))
    raw_original = Image.open(work / "original.png")
    primary_crop_box = job.get("primaryCropBox")
    if isinstance(primary_crop_box, list) and len(primary_crop_box) == 4:
        raw_original = crop_primary_item(raw_original, primary_crop_box)
    original = raw_original

    item_category = str(job.get("category") or "ring").lower()
    item_subtype = str(job.get("subType") or "").lower()
    props = torch.cuda.get_device_properties(0)
    vram_gib = props.total_memory / (1024**3)
    requested_pipe = job.get("pipelineType") or select_trellis2_pipeline_type(vram_gib)
    report: dict[str, Any] = {
        "worker": "trellis2_warm_daemon",
        "gpu": props.name,
        "vramGiB": round(vram_gib, 2),
        "pipelineType": requested_pipe,
        "category": item_category,
    }

    # --- Gate 1: Fast-first FLUX.2-klein-4B + live Vision verify + surgical retry ---
    if job.get("generateOpenSourceSemimount"):
        t_sm = time.perf_counter()
        fast_model = "black-forest-labs/FLUX.2-klein-4B"
        base_model = "black-forest-labs/FLUX.2-klein-base-4B"
        cur_prompt = job.get("semimountPrompt") or (
            f"Edit this {item_category} photograph into an empty polished precious-metal semi-mount setting, "
            "keeping the exact same camera angle, exact silhouette, and original metal color. "
            "Remove all diamonds and colored gemstones, revealing clean hollow empty prong baskets and drilled empty seats "
            "on a bright pure solid white studio background with soft even macro jewelry lighting."
        )
        best_semi = None
        best_score = -1
        gate1_history: list[dict[str, Any]] = []

        for g1_idx in range(2):
            # Attempt 1 ALWAYS uses fast 4-step (~18s); Attempt 2 escalates to base-4B only if score < 7
            model_to_use = fast_model if g1_idx == 0 else (base_model if best_score < 7 else fast_model)
            cand = run_flux_edit(pool, raw_original, cur_prompt, model_to_use, int(job.get("seed", 42)) + g1_idx * 73, save_stage)
            cand_path = work / f"semimount-attempt-{g1_idx + 1}.png"
            cand.save(cand_path)
            try:
                b64_img = base64.b64encode(cand_path.read_bytes()).decode("ascii")
                vres = post_api({
                    "action": "verify_semimount",
                    "jobId": job_id,
                    "leaseId": lease_id,
                    "processed": b64_img,
                    "prompt": cur_prompt,
                }, timeout=90)
                verdict = vres.get("verdict") or {}
                score = int(verdict.get("totalScore", 0))
                passed = bool(verdict.get("pass", False))
                gate1_history.append({"attempt": g1_idx + 1, "model": model_to_use.split("/")[-1], "score": score, "pass": passed, "defects": verdict.get("defects", [])})
                if score > best_score:
                    best_score = score
                    best_semi = cand
                save_stage(f"Gate 1 audit attempt {g1_idx + 1}: {score}/10 (pass={passed})")
                if passed and score >= 8:
                    break
                refined = verdict.get("refinedFluxPrompt")
                if refined and isinstance(refined, str) and len(refined.strip()) >= 30 and g1_idx == 0:
                    cur_prompt = refined.strip()
                else:
                    break
            except Exception as v_exc:
                save_stage(f"Gate 1 verify skipped ({v_exc}); continuing")
                best_semi = cand
                break

        original = best_semi or original
        original.save(work / "semimount-generated.png")
        report["semimountSeconds"] = round(time.perf_counter() - t_sm, 2)
        report["gate1History"] = gate1_history
        report["gate1BestScore"] = best_score
        if gate1_history and best_score < 7 and not job.get("semimountOnly"):
            last_defects = "; ".join(gate1_history[-1].get("defects") or []) or "semi-mount score below 7/10"
            raise RuntimeError(f"Gate 1 quality guard blocked 3D build ({best_score}/10): {last_defects}")

    clean_rgba = pool.prepare_clean_rgba(original)
    clean_rgba.save(work / "processed-0.png")

    # --- Gate 2: Warm TRELLIS.2-4B + crash-isolated PBR GLB bake ---
    glb_path = work / "metal.glb"
    seed = int(job.get("seed", 42))
    max_attempts = 2 if bool(job.get("enableMeshGate", True)) else 1
    gate2_result: dict[str, Any] = {}

    for attempt in range(max_attempts):
        attempt_seed = seed if attempt == 0 else seed + 101
        pipe = pool.get_trellis2(str(job.get("modelId") or "microsoft/TRELLIS.2-4B"), save_stage)
        save_stage(f"Warm TRELLIS.2 ({requested_pipe}) inference (attempt {attempt + 1}/{max_attempts})...")
        t_inf = time.perf_counter()
        with torch.inference_mode():
            mesh = pipe.run(clean_rgba, seed=attempt_seed, pipeline_type=requested_pipe, preprocess_image=False)[0]
        torch.cuda.synchronize()
        report["inferenceSeconds"] = round(time.perf_counter() - t_inf, 2)

        # Offload TRELLIS.2 from GPU BEFORE isolated subprocess bake so bake gets 100% of L4 VRAM
        pool.offload_all()
        mesh.simplify(16777216)
        t_post = time.perf_counter()
        save_stage("Baking PBR GLB (crash-isolated subprocess)...")
        fb = bake_glb_isolated(mesh, work, glb_path, int(job.get("decimationTarget", 60000)), int(job.get("textureSize", 1024)), save_stage)
        del mesh
        gc.collect()
        if fb:
            report["postprocessFallback"] = fb
        report["postprocessSeconds"] = round(time.perf_counter() - t_post, 2)

        gate2_result = validate_jewelry_mesh_integrity(glb_path, category=item_category, sub_type=item_subtype)
        if gate2_result["pass"] or attempt + 1 >= max_attempts:
            break
        save_stage(f"Gate 2 retry: {'; '.join(gate2_result['defects'])}")

    glb_bytes = glb_path.read_bytes()
    sha = hashlib.sha256(glb_bytes).hexdigest()
    t_up = time.perf_counter()
    save_stage(f"Uploading {len(glb_bytes)/1e6:.1f} MB GLB (6x parallel)...")
    upload_glb_parallel(job_id, lease_id, glb_bytes)
    report["uploadSeconds"] = round(time.perf_counter() - t_up, 2)
    report["totalSeconds"] = round(time.perf_counter() - t_job, 2)
    report.update(
        status="completed",
        meshIntegrityGate={
            "pass": gate2_result.get("pass", False),
            "checks": gate2_result.get("checks", {}),
            "defects": gate2_result.get("defects", []),
        },
        **(gate2_result.get("stats") or {}),
    )

    done_payload: dict[str, Any] = {
        "action": "complete",
        "jobId": job_id,
        "leaseId": lease_id,
        "sha256": sha,
        "report": report,
    }
    proc_img = work / "processed-0.png"
    if proc_img.exists():
        done_payload["processed"] = base64.b64encode(proc_img.read_bytes()).decode("ascii")
    post_api(done_payload, timeout=90)
    print(f"<<< Completed job {job_id[:8]} in {report['totalSeconds']}s ({len(glb_bytes)/1e6:.2f} MB GLB)", flush=True)


def main() -> None:
    if not BRIDGE_TOKEN:
        raise RuntimeError("JEWEL_BRIDGE_TOKEN is not set.")

    pool = WarmModelPool()
    post_api({"action": "heartbeat", "stage": "Colab L4 WARM DAEMON ONLINE — fast 90s builds ready!"}, timeout=20)
    print(f"\n✅ JEWEL WARM L4 DAEMON IS ON! Connected to {VERCEL_URL} (poll={POLL_SECONDS}s)", flush=True)
    print("   Models stay warm in RAM between uploads (~1.5–2 min per build). Click Stop (■) to turn OFF.\n", flush=True)

    try:
        while True:
            try:
                res = post_api({"action": "claim"}, timeout=45)
                job = res.get("job")
                if not job:
                    time.sleep(POLL_SECONDS)
                    continue
                print(f"\n>>> Claimed {job.get('category', 'jewelry')} job {job['id'][:8]}", flush=True)
                try:
                    process_job(pool, job)
                except Exception as job_exc:
                    err_msg = f"{type(job_exc).__name__}: {job_exc}"
                    print(f"!!! Job {job['id'][:8]} failed: {err_msg}", flush=True)
                    traceback.print_exc()
                    try:
                        post_api({"action": "failed", "jobId": job["id"], "leaseId": job["leaseId"], "error": err_msg[:1800]}, timeout=30)
                    except Exception:
                        pass
            except KeyboardInterrupt:
                raise
            except Exception as ex:
                print(f"[POLL WARN] {ex}", flush=True)
                time.sleep(5)
    except KeyboardInterrupt:
        print("\n⏹ Stopping Jewel Warm L4 Daemon...", flush=True)
    finally:
        try:
            post_api({"action": "offline", "stage": "Colab L4 turned OFF by user."}, timeout=10)
            print("🔴 Vercel status set to OFFLINE.", flush=True)
        except Exception:
            pass


if __name__ == "__main__":
    main()
