"""
Persistent Warm Resident GPU Worker for Jewel (Colab Pro L4).

Speed optimizations:
1. Pre-warms rembg, TRELLIS.2-4B, and FLUX.2-klein-4B on daemon startup so even Upload #1
   has zero cold-load delay.
2. Runs FLUX.2-klein-4B directly on GPU VRAM on 24 GB L4/A100 (no per-layer PCIe CPU-offload
   shuttling during 4-step denoising; automatic OOM fallback to model CPU offload).
3. Swaps only the active model onto GPU (~2s) instead of cold-reloading 24 GB from disk.
4. Uploads GLBs in 1.8 MB parallel chunks (3 requests for ~5.5 MB instead of 24) with automatic
   240 KB fallback for older deployments.
5. Isolates o_voxel.postprocess.to_glb in a crash-safe subprocess with automatic trimesh fallback.
"""

from __future__ import annotations

import base64
import concurrent.futures
import gc
import hashlib
import importlib
import io
import json
import os
import shutil
import subprocess
import sys
import time
import traceback
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

os.environ.setdefault("OPENCV_IO_ENABLE_OPENEXR", "1")
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

from PIL import Image

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))
if "/content/TRELLIS.2" not in sys.path:
    sys.path.insert(0, "/content/TRELLIS.2")

from trellis2_conditioning import (  # noqa: E402
    box_norm_to_xyxy,
    center_pad_rgba,
    crop_primary_item,
    dilate_mask,
    erode_mask_for_prongs,
    render_pixel_mask_overlay,
    rescue_blurry_ring_alpha,
    select_trellis2_pipeline_type,
    strip_bottom_drop_shadow,
    validate_jewelry_mesh_integrity,
    render_metal_contact_sheet,
    polygon_stone_mask,
    apply_recessed_metal_seat,
    center_stone_edit,
)

# --- Environment config passed by the thin Colab launcher ---
VERCEL_URL = os.environ.get("JEWEL_VERCEL_URL", "https://jewel-puce-ten.vercel.app").rstrip("/")
API = f"{VERCEL_URL}/api/colab"
BRIDGE_TOKEN = os.environ.get("JEWEL_BRIDGE_TOKEN", "").strip()
POLL_SECONDS = max(2, int(os.environ.get("JEWEL_POLL_SECONDS", "5")))
PREWARM_ENABLED = os.environ.get("JEWEL_PREWARM", "1").strip().lower() not in ("0", "false", "no")
FAST_FLUX_MODEL = "black-forest-labs/FLUX.2-klein-4B"
BASE_FLUX_MODEL = "black-forest-labs/FLUX.2-klein-base-4B"
DEFAULT_TRELLIS_MODEL = "microsoft/TRELLIS.2-4B"
DIRECT_CUDA_MIN_VRAM_GIB = 20.0
DUAL_RAM_CACHE_MIN_GIB = 80.0
FAST_CHUNK_SIZE = 1_800_000
LEGACY_CHUNK_SIZE = 240_000


def ensure_hf_token_from_file() -> None:
    if os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN"):
        return
    token_file = Path("/content/.hf_token")
    if token_file.is_file():
        tok = token_file.read_text(encoding="utf-8").strip()
        if tok:
            os.environ["HF_TOKEN"] = tok
            os.environ["HUGGING_FACE_HUB_TOKEN"] = tok


def get_host_ram_gib() -> float:
    try:
        meminfo = Path("/proc/meminfo").read_text(encoding="utf-8")
        for line in meminfo.splitlines():
            if line.startswith("MemTotal:"):
                kb = int(line.split()[1])
                return kb / (1024.0 * 1024.0)
    except Exception:
        pass
    try:
        pages = os.sysconf("SC_PHYS_PAGES")
        page_size = os.sysconf("SC_PAGE_SIZE")
        if pages > 0 and page_size > 0:
            return (pages * page_size) / (1024.0**3)
    except Exception:
        pass
    return 0.0


def get_vram_gib() -> float:
    import torch

    if not torch.cuda.is_available():
        return 0.0
    return torch.cuda.get_device_properties(0).total_memory / (1024.0**3)


def post_api(payload: dict[str, Any], timeout: int = 120) -> dict[str, Any]:
    req = urllib.request.Request(
        API,
        data=json.dumps({**payload, "workerProtocol": 2, "semimountRecoveryVersion": 3}).encode("utf-8"),
        headers={
            "X-Jewel-Token": BRIDGE_TOKEN,
            "Content-Type": "application/json",
            "User-Agent": "JewelColabWorker/2.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        # urllib omits the JSON response from str(exc). Preserve its type for upload fallbacks.
        try:
            detail = json.loads(exc.read(8192)).get("error")
        except (ValueError, AttributeError):
            detail = None
        if isinstance(detail, str):
            exc.msg = f"{exc.reason}: {detail[:650]}"
        raise


def verify_candidate(job_id: str, lease_id: str, image: bytes, prompt: str = "", generation_attempt: int | None = None) -> dict:
    """Submit the exact PNG again on temporary outages without another GPU generation."""
    digest = hashlib.sha256(image).hexdigest()
    identity = {"jobId": job_id, "leaseId": lease_id, "sha256": digest}

    def send(payload: dict, timeout: int) -> dict:
        for retry in range(2):
            try:
                return post_api(payload, timeout=timeout)
            except urllib.error.HTTPError as exc:
                if retry or exc.code not in (429, 500, 502, 503, 504):
                    raise
                reason = f"HTTP {exc.code}"
            except (TimeoutError, urllib.error.URLError, ConnectionError) as exc:
                if retry:
                    raise
                reason = type(exc).__name__
            print(f"  [{job_id[:8]}] Step 3 {reason}; retrying the same image in 3s.", flush=True)
            time.sleep(3)
        raise RuntimeError("Step 3 transfer stopped.")

    payload = {**identity, "action": "verify_semimount", "prompt": prompt}
    if generation_attempt is not None:
        payload["generationAttempt"] = generation_attempt
    if len(image) <= 2_200_000:
        payload["processed"] = base64.b64encode(image).decode("ascii")
    else:
        # Keep all pixels and stay below the deployment's per-request body limit.
        for offset in range(0, len(image), FAST_CHUNK_SIZE):
            data = base64.b64encode(image[offset:offset + FAST_CHUNK_SIZE]).decode("ascii")
            send({**identity, "action": "semimount_chunk", "offset": offset, "data": data}, 60)
        payload["imageBytes"] = len(image)
    result = send(payload, 315)
    deadline = time.monotonic() + 310
    while result.get("pending") and time.monotonic() < deadline:
        time.sleep(5)
        # The server already holds the exact PNG. Poll by checksum only.
        result = send({**identity, "action":"verify_semimount", "prompt":prompt,
                       "imageBytes":len(image), **({"generationAttempt":generation_attempt} if generation_attempt else {})}, 315)
    if not isinstance(result.get("verdict", {}).get("pass"), bool):
        raise RuntimeError("Step 3 did not return a verification decision.")
    return result["verdict"]


def resume_candidate(job: dict, path: Path) -> Image.Image | None:
    """Reuse this job's saved FLUX output, including a legacy output still on Colab disk."""
    gate = (job.get("gates") or {}).get("semimount") or {}
    stored = gate.get("status") in ("checking", "inconclusive") and bool(gate.get("proofUrl"))
    digest = gate.get("inputHash") if stored else None
    data = path.read_bytes() if path.is_file() else None
    if stored and (not data or hashlib.sha256(data).hexdigest() != digest):
        expected = f"/api/assets/{job['sessionId']}/semimount-proof-{job['id']}-{gate['attempt']}.png"
        if gate["proofUrl"] != expected:
            raise RuntimeError("Step 3 saved evidence does not match this job.")
        with urllib.request.urlopen(VERCEL_URL + expected, timeout=60) as response:
            data = response.read(12 * 1024 * 1024 + 1)
        if hashlib.sha256(data).hexdigest() != digest:
            raise RuntimeError("Step 3 saved evidence checksum mismatch.")
        path.write_bytes(data)
    if not data:
        return None
    try:
        with Image.open(io.BytesIO(data)) as image:
            return image.convert("RGB")
    except OSError:
        if stored:
            raise RuntimeError("Step 3 saved evidence is not a readable image.")
        return None


def ensure_flux2_pipeline_cls(save_stage) -> Any:
    """Import Flux2KleinPipeline, installing diffusers/accelerate/sentencepiece (--no-deps) once if missing."""
    try:
        from diffusers import Flux2KleinPipeline
        return Flux2KleinPipeline
    except ImportError:
        pass

    def _run_pip(args: list[str]) -> tuple[bool, str]:
        p = subprocess.run(
            [sys.executable, "-m", "pip", "install", "--no-deps", "--quiet", *args],
            capture_output=True,
            text=True,
        )
        return p.returncode == 0, (p.stderr or p.stdout or "").strip()

    save_stage("Installing diffusers with FLUX.2-klein support (one-time, --no-deps)...")
    ok, err = _run_pip(["--upgrade", "diffusers", "accelerate", "sentencepiece"])
    importlib.invalidate_caches()
    try:
        from diffusers import Flux2KleinPipeline  # type: ignore
        return Flux2KleinPipeline
    except ImportError:
        ok2, err2 = _run_pip(["https://github.com/huggingface/diffusers/archive/refs/heads/main.zip"])
        importlib.invalidate_caches()
        if not ok2:
            raise RuntimeError(f"diffusers install failed: {err2[-400:] or err[-400:]}")
        from diffusers import Flux2KleinPipeline  # type: ignore
        return Flux2KleinPipeline


class WarmModelPool:
    """Holds FLUX.2, TRELLIS.2, and rembg warm in host RAM and swaps onto GPU on demand."""

    def __init__(self) -> None:
        self.flux_pipes: dict[str, Any] = {}
        self.flux_offloaded: dict[str, bool] = {}
        self.trellis_pipe: Any = None
        self.sam2_predictor: Any = None
        self.sam2_unavailable: bool = False
        self.rembg_session: Any = None
        self.active_gpu_model: str | None = None
        self.host_ram_gib: float = get_host_ram_gib()

    def is_flux_offloaded(self, model_id: str) -> bool:
        return bool(self.flux_offloaded.get(model_id, False))

    def _free_gpu(self) -> None:
        import torch

        if self.trellis_pipe is not None and self.active_gpu_model == "trellis2":
            try:
                self.trellis_pipe.cpu()
            except Exception:
                pass
        if self.sam2_predictor is not None and self.active_gpu_model == "sam2":
            try:
                self.sam2_predictor.model.to("cpu")
            except Exception:
                pass
        for mid, pipe in self.flux_pipes.items():
            if self.active_gpu_model == f"flux:{mid}":
                try:
                    if self.flux_offloaded.get(mid):
                        if hasattr(pipe, "maybe_free_model_hooks"):
                            pipe.maybe_free_model_hooks()
                    else:
                        pipe.to("cpu")
                except Exception:
                    pass
        self.active_gpu_model = None
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    def get_sam2(self, save_stage) -> Any:
        if self.sam2_unavailable:
            return None
        try:
            import torch
            from sam2.sam2_image_predictor import SAM2ImagePredictor  # type: ignore
        except Exception:
            self.sam2_unavailable = True
            return None
        self._free_gpu()
        if self.sam2_predictor is None:
            try:
                save_stage("Gate 1: loading SAM 2 pixel segmentation model (one-time)...")
                self.sam2_predictor = SAM2ImagePredictor.from_pretrained("facebook/sam2.1-hiera-small")
            except Exception as exc:
                print(f"  [SAM2 WARN] SAM 2 unavailable ({exc}); falling back to polygon contours.", flush=True)
                self.sam2_unavailable = True
                return None
        try:
            self.sam2_predictor.model.to("cuda" if torch.cuda.is_available() else "cpu")
            self.active_gpu_model = "sam2"
        except Exception:
            pass
        return self.sam2_predictor

    def get_rembg_session(self) -> Any:
        if self.rembg_session is None:
            from rembg import new_session
            self.rembg_session = new_session("u2net")
        return self.rembg_session

    def cutout(self, original: Image.Image) -> Image.Image:
        from rembg import remove

        rgb = original.convert("RGB")
        rgb.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        cutout = remove(rgb, session=self.get_rembg_session())
        cutout = rescue_blurry_ring_alpha(rgb, cutout)
        return strip_bottom_drop_shadow(cutout)

    def prepare_clean_rgba(self, original: Image.Image) -> Image.Image:
        return center_pad_rgba(self.cutout(original), target_size=1024, margin_ratio=0.08)

    def _load_flux_into_ram(self, model_id: str, save_stage) -> Any:
        import torch

        if model_id not in self.flux_pipes:
            Flux2KleinPipeline = ensure_flux2_pipeline_cls(save_stage)
            # Keep at most 1 cached FLUX model in RAM to stay well under Colab RAM limits
            if len(self.flux_pipes) >= 1:
                self.flux_pipes.clear()
                self.flux_offloaded.clear()
                gc.collect()
            save_stage(f"Loading {model_id.split('/')[-1]} into warm RAM cache (one-time)...")
            major, _ = torch.cuda.get_device_capability(0)
            flux_dtype = torch.bfloat16 if major >= 8 else torch.float16
            pipe = Flux2KleinPipeline.from_pretrained(model_id, torch_dtype=flux_dtype)
            self.flux_pipes[model_id] = pipe
            self.flux_offloaded[model_id] = False
        return self.flux_pipes[model_id]

    def enable_flux_cpu_offload(self, model_id: str) -> Any:
        import torch

        pipe = self.flux_pipes[model_id]
        try:
            pipe.to("cpu")
        except Exception:
            pass
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        pipe.enable_model_cpu_offload()
        self.flux_offloaded[model_id] = True
        self.active_gpu_model = f"flux:{model_id}"
        return pipe

    def get_flux(self, model_id: str, save_stage) -> tuple[Any, str, float]:
        import torch

        t0 = time.perf_counter()
        if self.active_gpu_model == f"flux:{model_id}" and model_id in self.flux_pipes:
            mode = "cpu_offload" if self.flux_offloaded.get(model_id) else "direct_cuda"
            return self.flux_pipes[model_id], mode, round(time.perf_counter() - t0, 2)

        self._free_gpu()
        pipe = self._load_flux_into_ram(model_id, save_stage)

        vram_gib = get_vram_gib()
        if not self.flux_offloaded.get(model_id) and vram_gib >= DIRECT_CUDA_MIN_VRAM_GIB:
            try:
                pipe.to("cuda")
                self.active_gpu_model = f"flux:{model_id}"
                return pipe, "direct_cuda", round(time.perf_counter() - t0, 2)
            except torch.cuda.OutOfMemoryError:
                print(f"  [WARN] Direct CUDA load OOM on {model_id}; switching to model CPU offload.", flush=True)
                self.enable_flux_cpu_offload(model_id)
                return pipe, "cpu_offload", round(time.perf_counter() - t0, 2)

        if not self.flux_offloaded.get(model_id):
            pipe.enable_model_cpu_offload()
            self.flux_offloaded[model_id] = True
        self.active_gpu_model = f"flux:{model_id}"
        return pipe, "cpu_offload", round(time.perf_counter() - t0, 2)

    def _load_trellis2_into_ram(self, model_id: str, save_stage) -> Any:
        import torch
        from huggingface_hub import snapshot_download
        import trellis2.pipelines.rembg as _t2_rembg
        from trellis2.pipelines import Trellis2ImageTo3DPipeline

        if self.trellis_pipe is None:
            save_stage("Loading microsoft/TRELLIS.2-4B into warm RAM cache (one-time)...")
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
            try:
                self.trellis_pipe.cpu()
            except Exception:
                pass
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        return self.trellis_pipe

    def get_trellis2(self, model_id: str, save_stage) -> tuple[Any, float]:
        t0 = time.perf_counter()
        if self.active_gpu_model == "trellis2" and self.trellis_pipe is not None:
            return self.trellis_pipe, round(time.perf_counter() - t0, 2)

        self._free_gpu()
        # On standard-RAM runtimes (<36 GiB), release cached FLUX weights before loading TRELLIS.2
        if self.host_ram_gib > 0 and self.host_ram_gib < DUAL_RAM_CACHE_MIN_GIB and self.flux_pipes:
            self.flux_pipes.clear()
            self.flux_offloaded.clear()
            gc.collect()

        pipe = self._load_trellis2_into_ram(model_id, save_stage)
        pipe.cuda()
        self.active_gpu_model = "trellis2"
        return pipe, round(time.perf_counter() - t0, 2)

    def prewarm(self, notify) -> None:
        """Pre-load rembg, TRELLIS.2-4B, and (on High-RAM L4) FLUX.2-klein-4B into warm RAM."""
        t0 = time.perf_counter()
        vram_gib = get_vram_gib()
        print(f"[PREWARM] Host RAM: {self.host_ram_gib:.1f} GiB | GPU VRAM: {vram_gib:.1f} GiB", flush=True)

        notify("Warming rembg + TRELLIS.2-4B into RAM (one-time ~45s)...")
        self.get_rembg_session()
        self._load_trellis2_into_ram(DEFAULT_TRELLIS_MODEL, notify)
        print(f"[PREWARM] rembg + TRELLIS.2-4B cached in RAM ({time.perf_counter() - t0:.1f}s).", flush=True)

        if self.host_ram_gib == 0 or self.host_ram_gib >= DUAL_RAM_CACHE_MIN_GIB:
            notify("Warming FLUX.2-klein-4B onto L4 GPU for instant Gate 1...")
            _, mode, _ = self.get_flux(FAST_FLUX_MODEL, notify)
            print(f"[PREWARM] FLUX.2-klein-4B ready ({mode}) in {time.perf_counter() - t0:.1f}s total.", flush=True)
        else:
            print(f"[PREWARM] Standard RAM ({self.host_ram_gib:.1f} GiB < {DUAL_RAM_CACHE_MIN_GIB} GiB): keeping TRELLIS.2 warm; FLUX.2 loads on demand.", flush=True)

    def offload_all(self) -> None:
        self._free_gpu()

    def release_non_trellis_ram(self) -> None:
        """Evict FLUX and SAM 2 from CPU RAM before TRELLIS/o_voxel bake to stay well under 53 GiB Colab RAM."""
        self._free_gpu()
        if self.flux_pipes:
            self.flux_pipes.clear()
            self.flux_offloaded.clear()
        if self.sam2_predictor is not None:
            self.sam2_predictor = None
        gc.collect()
        try:
            import torch
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass


def run_flux_edit(
    pool: WarmModelPool,
    original: Image.Image,
    prompt: str,
    model_id: str,
    seed: int,
    save_stage,
    stone_mask: Image.Image | None = None,
) -> tuple[Image.Image, str, float]:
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
    edit_mask = None
    if stone_mask is not None:
        clean, edit_mask = center_stone_edit(pool.cutout(original), stone_mask)
        preserved = Image.new("RGB", clean.size, "white")
        preserved.paste(clean, mask=clean.getchannel("A"))
        guide, _ = apply_recessed_metal_seat(clean, np.asarray(edit_mask), feather_radius=0.7)
        rgb_in = Image.new("RGB", clean.size, "white")
        rgb_in.paste(guide, mask=guide.getchannel("A"))
    elif corner_lum < 55.0 and corner_std < 30.0:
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

    pipe, flux_mode, swap_s = pool.get_flux(model_id, save_stage)
    save_stage(f"Running warm {model_id.split('/')[-1]} ({steps} steps, {flux_mode})...")

    def _invoke(p: Any, offloaded: bool) -> Image.Image:
        gen_dev = "cpu" if offloaded else "cuda"
        generator = torch.Generator(device=gen_dev).manual_seed(int(seed))
        with torch.inference_mode():
            out = p(
                prompt=prompt,
                image=rgb_in,
                height=h,
                width=w,
                num_inference_steps=steps,
                guidance_scale=guidance,
                generator=generator,
            ).images[0]
        torch.cuda.synchronize()
        return out

    try:
        edited = _invoke(pipe, pool.is_flux_offloaded(model_id))
    except torch.cuda.OutOfMemoryError:
        if pool.is_flux_offloaded(model_id):
            raise
        save_stage("FLUX.2 direct GPU OOM — retrying seamlessly with CPU offload...")
        pipe = pool.enable_flux_cpu_offload(model_id)
        flux_mode = "cpu_offload"
        edited = _invoke(pipe, True)

    if edit_mask is not None:
        # FLUX may redraw the entire setting. Only its proposed seat interiors
        # enter this candidate. The normal visual audit checks the composite.
        edited_rgb = edited.convert("RGB")
        if edited_rgb.size != preserved.size:
            edited_rgb = edited_rgb.resize(preserved.size, Image.Resampling.LANCZOS)
        edited = Image.composite(edited_rgb, preserved, edit_mask)
    return edited, flux_mode, swap_s


def build_pixel_stone_mask(
    pool: WarmModelPool,
    photo_rgb: Image.Image,
    stones: list[dict[str, Any]],
    erode_px: int = 1,
    dilate_px: int = 0,
    exclude_boxes: list[list[float]] | None = None,
    save_stage=None,
) -> tuple[Any, str]:
    """Produce a pixel-exact uint8 gemstone mask (255=stone) via SAM 2 with safe polygon fallback."""
    import numpy as np

    w, h = photo_rgb.size
    if not stones:
        return np.zeros((h, w), dtype=np.uint8), "zero_stones"

    predictor = pool.get_sam2(save_stage or (lambda _: None)) if pool is not None and hasattr(pool, "get_sam2") else None
    mask_source = "polygon_fallback"
    if predictor is not None:
        try:
            import torch

            np_rgb = np.asarray(photo_rgb.convert("RGB"), dtype=np.uint8)
            combined = np.zeros((h, w), dtype=np.uint8)
            use_bf16 = torch.cuda.is_available() and torch.cuda.get_device_capability(0)[0] >= 8
            ctx = torch.autocast("cuda", dtype=torch.bfloat16) if use_bf16 else torch.inference_mode()
            with torch.inference_mode(), ctx:
                predictor.set_image(np_rgb)
                for stone in stones:
                    box = stone.get("box")
                    if not isinstance(box, (list, tuple)) or len(box) != 4:
                        continue
                    x0, y0, x1, y1 = box_norm_to_xyxy(list(box), w, h)
                    box_arr = np.array([x0, y0, x1, y1], dtype=np.float32)
                    center_pt = np.array([[(x0 + x1) / 2.0, (y0 + y1) / 2.0]], dtype=np.float32)
                    center_lbl = np.array([1], dtype=np.int32)
                    masks, scores, _ = predictor.predict(
                        point_coords=center_pt,
                        point_labels=center_lbl,
                        box=box_arr,
                        multimask_output=True,
                    )
                    best = (masks[int(np.argmax(scores))] > 0).astype(np.uint8) * 255
                    # Clip to slightly padded box so SAM 2 never accidentally swallows adjacent metal shank
                    bw, bh = max(2, x1 - x0), max(2, y1 - y0)
                    px0, py0 = max(0, x0 - int(bw * 0.14)), max(0, y0 - int(bh * 0.14))
                    px1, py1 = min(w, x1 + int(bw * 0.14)), min(h, y1 + int(bh * 0.14))
                    clipped = np.zeros_like(best)
                    clipped[py0:py1, px0:px1] = best[py0:py1, px0:px1]
                    combined = np.maximum(combined, clipped)
            if np.any(combined > 0):
                mask = combined
                mask_source = "sam2:facebook/sam2.1-hiera-small"
            else:
                mask = polygon_stone_mask(stones, w, h, mask_inset=0.04)
        except Exception as exc:
            print(f"  [SAM2 WARN] SAM 2 inference fell back to polygons: {exc}", flush=True)
            mask = polygon_stone_mask(stones, w, h, mask_inset=0.04)
    else:
        mask = polygon_stone_mask(stones, w, h, mask_inset=0.04)

    if erode_px > 0:
        mask = erode_mask_for_prongs(mask, radius_px=erode_px)
    if dilate_px > 0:
        mask = dilate_mask(mask, radius_px=dilate_px)
    if exclude_boxes:
        for ebox in exclude_boxes:
            if isinstance(ebox, (list, tuple)) and len(ebox) == 4:
                ex0, ey0, ex1, ey1 = box_norm_to_xyxy(list(ebox), w, h)
                mask[ey0:ey1, ex0:ex1] = 0
    return mask, mask_source


def run_pixel_mask_gate(
    pool: WarmModelPool,
    raw_original: Image.Image,
    job: dict[str, Any],
    work: Path,
    save_stage,
) -> tuple[Image.Image | None, dict[str, Any]]:
    """Gate 1 (Colab): SAM 2 pixel-level stone/metal masking + expert refinement loop (up to 3 rounds)."""
    import numpy as np

    job_id = str(job["id"])
    lease_id = str(job["leaseId"])
    stones = list(job.get("stones") or [])
    erode_px = 1
    dilate_px = 0
    exclude_boxes: list[list[float]] = []

    photo_rgb = raw_original.convert("RGB")
    photo_rgb.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
    cutout_alpha: np.ndarray | None = None
    try:
        cutout_img = pool.cutout(photo_rgb)
        if cutout_img is not None and hasattr(cutout_img, "getchannel"):
            cutout_alpha = np.asarray(cutout_img.getchannel("A"), dtype=np.uint8)
    except Exception:
        cutout_alpha = None

    final_mask: np.ndarray | None = None
    mask_source = "none"
    history: list[dict[str, Any]] = []

    for m_idx in range(3):
        save_stage(f"Gate 1: pixel-level SAM 2 masking ({len(stones)} stones, pass {m_idx + 1}/3)...")
        mask_arr, mask_source = build_pixel_stone_mask(
            pool,
            photo_rgb,
            stones,
            erode_px=erode_px,
            dilate_px=dilate_px,
            exclude_boxes=exclude_boxes,
            save_stage=save_stage,
        )
        final_mask = mask_arr
        overlay = render_pixel_mask_overlay(photo_rgb, mask_arr, cutout_alpha)
        overlay_path = work / f"pixel-mask-proof-{m_idx + 1}.png"
        overlay.save(overlay_path)

        buf = io.BytesIO()
        overlay.save(buf, format="PNG", optimize=True)
        payload = {
            "action": "verify_pixel_mask",
            "jobId": job_id,
            "leaseId": lease_id,
            "processed": base64.b64encode(buf.getvalue()).decode("ascii"),
            "sha256": hashlib.sha256(buf.getvalue()).hexdigest(),
            "generationAttempt": m_idx + 1,
            "report": {"maskSource": mask_source, "stoneCount": len(stones), "erodePx": erode_px, "dilatePx": dilate_px},
        }
        verdict: dict[str, Any] = {}
        try:
            for retry in range(2):
                try:
                    verdict = (post_api(payload, timeout=100) or {}).get("verdict") or {}
                    break
                except urllib.error.HTTPError as exc:
                    if exc.code == 400 and "Invalid bridge fields" in str(exc):
                        # Older server without verify_pixel_mask; proceed cleanly with SAM 2 mask.
                        return Image.fromarray(final_mask, mode="L"), {"maskSource": mask_source, "skipped": True}
                    if retry or exc.code not in (429, 500, 502, 503, 504):
                        raise
                    time.sleep(4)
        except Exception as exc:
            print(f"  [GATE 1 WARN] Pixel-mask expert unavailable ({exc}); proceeding with SAM 2 mask.", flush=True)
            break

        score = int(verdict.get("totalScore", 0))
        passed = bool(verdict.get("pass", False))
        history.append({"attempt": m_idx + 1, "score": score, "pass": passed, "defects": verdict.get("defects", [])})
        save_stage(f"Gate 1 pixel-mask expert {m_idx + 1}/3: {score}/10 (pass={passed})")
        if passed:
            break

        added = verdict.get("additionalStoneBoxes") or []
        for idx_a, abox in enumerate(added):
            if isinstance(abox, (list, tuple)) and len(abox) == 4:
                stones.append({"id": f"M{m_idx + 1}_{idx_a + 1}", "box": [float(v) for v in abox], "contour": []})
        excl = verdict.get("excludeBoxes") or []
        for ebox in excl:
            if isinstance(ebox, (list, tuple)) and len(ebox) == 4:
                exclude_boxes.append([float(v) for v in ebox])
        if isinstance(verdict.get("erodePx"), (int, float)) and int(verdict["erodePx"]) > 0:
            erode_px = min(4, erode_px + int(verdict["erodePx"]))
        if isinstance(verdict.get("dilatePx"), (int, float)) and int(verdict["dilatePx"]) > 0:
            dilate_px = min(4, dilate_px + int(verdict["dilatePx"]))

    # Release SAM 2 completely off GPU & RAM before FLUX loads
    if pool is not None:
        if hasattr(pool, "offload_all"):
            pool.offload_all()
        if hasattr(pool, "sam2_predictor"):
            pool.sam2_predictor = None
        gc.collect()

    mask_img = Image.fromarray(final_mask, mode="L") if final_mask is not None and np.any(final_mask > 0) else None
    return mask_img, {"maskSource": mask_source, "stoneCount": len(stones), "history": history}


def run_local_correction(
    pool,
    full_photo,
    job,
    prompt,
    seed,
    save_stage,
    model_id=BASE_FLUX_MODEL,
    custom_mask: Image.Image | None = None,
):
    """Guide FLUX with pixel-exact SAM 2 or detected stone interiors. Only the generated image is sent for approval."""
    stones = job.get("stones") or []
    mask = custom_mask
    if mask is None and stones:
        # Use the detected ellipse if an outline has drifted outside its stone box.
        regions = []
        for stone in stones:
            y0, x0, y1, x1 = stone["box"]
            mx, my = 0.12 * (x1 - x0), 0.12 * (y1 - y0)
            points = stone.get("contour") or []
            outside = sum(not (x0-mx <= x <= x1+mx and y0-my <= y <= y1+my) for x, y in points)
            regions.append({**stone, "contour": [] if outside > 0.2 * len(points) else points})
        mask = Image.fromarray(polygon_stone_mask(regions, *full_photo.size, mask_inset=job.get("maskInset", 0.08)))
    photo = full_photo
    crop = job.get("primaryCropBox")
    if crop:
        photo = crop_primary_item(photo, crop)
        if mask is not None and custom_mask is None:
            mask = crop_primary_item(mask, crop)
    if mask is not None:
        if mask.size != photo.size:
            mask = mask.resize(photo.size, Image.Resampling.NEAREST)
        prompt = ("The subdued stone interiors mark the editing regions. Render the visible metal rims and prongs "
                  "around empty seats in their original locations. " + prompt)
    return run_flux_edit(pool, photo, prompt, model_id, seed, save_stage, stone_mask=mask)


def save_bake_input(mesh: Any, work_dir: Path) -> Path:
    """Serialize TRELLIS.2 mesh tensors to disk so the caller can `del mesh` BEFORE spawning the bake subprocess."""
    import torch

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
    return bake_pt


def bake_glb_isolated(bake_pt: Path, glb_path: Path, dec_target: int, tex_size: int, save_stage) -> str:
    """Run o_voxel.postprocess.to_glb in a crash-isolated subprocess without duplicating mesh tensors in parent RAM."""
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
        import torch
        import trimesh
        d = torch.load(str(bake_pt), map_location="cpu", weights_only=False)
        tm = trimesh.Trimesh(vertices=d["vertices"].numpy(), faces=d["faces"].numpy(), process=True)
        tm.export(str(glb_path))
        del d, tm
        gc.collect()
        fallback_used = f"trimesh_direct_after_{rc}"

    bake_pt.unlink(missing_ok=True)
    return fallback_used


def upload_glb_parallel(job_id: str, lease_id: str, glb_bytes: bytes) -> tuple[int, int]:
    """Upload GLB in 1.8 MB parallel chunks with retries and automatic 240 KB legacy fallback."""

    def _send_one(off: int, b64: str) -> None:
        last_exc: Exception | None = None
        for attempt in range(3):
            try:
                post_api({
                    "action": "chunk",
                    "jobId": job_id,
                    "leaseId": lease_id,
                    "offset": off,
                    "data": b64,
                }, timeout=90)
                return
            except urllib.error.HTTPError as he:
                if he.code in (400, 413):
                    raise
                last_exc = he
            except Exception as ex:
                last_exc = ex
            time.sleep(0.5 * (attempt + 1))
        assert last_exc is not None
        raise last_exc

    def _upload_with_size(chunk_size: int) -> int:
        chunks = [
            (off, base64.b64encode(glb_bytes[off:off + chunk_size]).decode("ascii"))
            for off in range(0, len(glb_bytes), chunk_size)
        ]
        # Probe/send chunk 0 first so a legacy server rejecting >300KB fails cleanly with 0 orphan chunks
        _send_one(*chunks[0])
        if len(chunks) > 1:
            with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, len(chunks) - 1)) as ex:
                list(ex.map(lambda item: _send_one(item[0], item[1]), chunks[1:]))
        return len(chunks)

    try:
        count = _upload_with_size(FAST_CHUNK_SIZE)
        return count, FAST_CHUNK_SIZE
    except urllib.error.HTTPError as he:
        if he.code not in (400, 413):
            raise
        print(f"  [UPLOAD] Server rejected {FAST_CHUNK_SIZE // 1000}KB chunk (HTTP {he.code}); falling back to 240KB parallel chunks.", flush=True)
        count = _upload_with_size(LEGACY_CHUNK_SIZE)
        return count, LEGACY_CHUNK_SIZE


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
    with Image.open(work / "original.png") as uploaded:
        full_photo = uploaded.copy()
    raw_original = full_photo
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
        "worker": "trellis2_warm_daemon_v2",
        "gpu": props.name,
        "vramGiB": round(vram_gib, 2),
        "hostRamGiB": round(pool.host_ram_gib, 1),
        "pipelineType": requested_pipe,
        "category": item_category,
    }

    # --- Gate 1 (Colab): Pixel-level SAM 2 stone & metal masking + expert refinement ---
    sam2_mask_img: Image.Image | None = None
    if job.get("generateOpenSourceSemimount") and not job.get("resumeSemimountAttempt"):
        sam2_mask_img, mask_report = run_pixel_mask_gate(pool, raw_original, job, work, save_stage)
        report["pixelMaskGate"] = mask_report

    # --- Gate 2: FLUX.2 metal-only generation + expert refinement loop (up to 5 iterations) ---
    if job.get("generateOpenSourceSemimount"):
        t_sm = time.perf_counter()
        cur_prompt = job.get("semimountPrompt") or (
            f"Edit this {item_category} photograph into an empty polished precious-metal semi-mount setting, "
            "keeping the exact same camera angle, exact silhouette, and original metal color. "
            "Remove all diamonds and colored gemstones, revealing clean hollow empty prong baskets and drilled empty seats "
            "on a bright pure solid white studio background with soft even macro jewelry lighting."
        )
        best_semi = None
        best_score = -1
        gate1_history: list[dict[str, Any]] = []
        flux_swap_total = 0.0
        last_flux_mode = "direct_cuda"
        use_masked_next = False

        resume = int(job.get("resumeSemimountAttempt") or 1)
        if job.get("resumeSemimountAttempt"):
            gate = (job.get("gates") or {}).get("semimount") or {}
            current = job.get("semimountGeneration") or {}
            cur_prompt = ((gate.get("actionTaken") if gate.get("status") == "failed" else current.get("prompt"))
                          or cur_prompt)
        requested_flux = str(job.get("fluxModelId") or "").strip()
        prefer_base_first = (
            requested_flux == BASE_FLUX_MODEL
            or len(job.get("stones") or []) >= 8
        )
        max_flux_attempts = 3 if job.get("resumeSemimountAttempt") == 3 else 5
        for g1_idx in range(resume - 1, max_flux_attempts):
            model_to_use = (BASE_FLUX_MODEL if prefer_base_first else FAST_FLUX_MODEL) if g1_idx == 0 else BASE_FLUX_MODEL
            cand_path = work / f"semimount-attempt-{g1_idx + 1}.png"
            cached = None
            if job.get("resumeSemimountAttempt") == g1_idx + 1:
                cached = resume_candidate(job, cand_path)
            try:
                if cached is not None:
                    save_stage(f"Resuming Gate 2 with saved candidate {g1_idx + 1}...")
                    cand, flux_mode, swap_s = cached, "saved_candidate", 0.0
                    if g1_idx == 2:
                        model_to_use = "saved-third-candidate"
                elif job.get("resumeSemimountAttempt") == 3 and g1_idx == 2:
                    save_stage("Gate 2: editing detected stone regions on Colab L4...")
                    cand, flux_mode, swap_s = run_local_correction(
                        pool, full_photo, job, cur_prompt, int(job.get("seed", 42)) + g1_idx * 73, save_stage, model_to_use)
                elif use_masked_next and sam2_mask_img is not None:
                    import numpy as np
                    dilated = Image.fromarray(dilate_mask(np.asarray(sam2_mask_img, dtype=np.uint8), radius_px=3), mode="L")
                    save_stage(f"Gate 2: SAM 2 pixel-masked FLUX pass {g1_idx + 1}/{max_flux_attempts} (preserving metal)...")
                    cand, flux_mode, swap_s = run_local_correction(
                        pool, raw_original, job, cur_prompt, int(job.get("seed", 42)) + g1_idx * 73, save_stage, model_to_use, custom_mask=dilated)
                else:
                    save_stage(f"Gate 2: full-frame FLUX metal-only pass {g1_idx + 1}/{max_flux_attempts}...")
                    cand, flux_mode, swap_s = run_flux_edit(
                        pool, raw_original, cur_prompt, model_to_use, int(job.get("seed", 42)) + g1_idx * 73, save_stage)
                flux_swap_total += swap_s
                last_flux_mode = flux_mode
                if cached is None:
                    cand.save(cand_path)
            except Exception as generation_error:
                if g1_idx + 1 >= max_flux_attempts:
                    raise RuntimeError(f"Gate 2 could not generate candidate {g1_idx + 1} on Colab: {generation_error}") from generation_error
                gate1_history.append({"attempt": g1_idx + 1, "generationError": str(generation_error)[:500]})
                save_stage(f"Gate 2 generation attempt {g1_idx + 1} failed; trying next pass...")
                continue
            try:
                verdict = verify_candidate(job_id, lease_id, cand_path.read_bytes(), cur_prompt, g1_idx + 1)
                score = int(verdict.get("totalScore", 0))
                passed = bool(verdict.get("pass", False))
                gate1_history.append({
                    "attempt": g1_idx + 1,
                    "model": model_to_use.split("/")[-1],
                    "fluxMode": flux_mode,
                    "score": score,
                    "pass": passed,
                    "defects": verdict.get("defects", []),
                })
                if passed and score > best_score:
                    best_score = score
                    best_semi = cand
                save_stage(f"Gate 2 expert verdict {g1_idx + 1}/{max_flux_attempts}: {score}/10 (pass={passed})")
                if passed and score >= 8:
                    break
                # Only switch to SAM 2 metal-preserving composite when diamonds are already gone/mostly gone
                # and metal geometry/prongs drifted — never paste back unremoved diamonds!
                stones_cleared = int(verdict.get("diamondsRemoved", 0)) >= 1
                metal_drifted = int(verdict.get("headAndProngFidelity", 2)) < 2 or int(verdict.get("shankAndHoleIntact", 2)) < 2
                use_masked_next = bool(stones_cleared and metal_drifted and not use_masked_next and sam2_mask_img is not None)
                refined = verdict.get("refinedFluxPrompt")
                if refined and isinstance(refined, str) and len(refined.strip()) >= 30 and g1_idx + 1 < max_flux_attempts:
                    cur_prompt = refined.strip()
            except Exception as v_exc:
                raise RuntimeError(f"Gate 2 verification unavailable; 3D generation blocked: {v_exc}") from v_exc

        if best_semi is None:
            defects = "; ".join(gate1_history[-1].get("defects", [])) if gate1_history else "No passing verdict"
            raise RuntimeError(f"Step 3 rejected all attempts: {defects}")
        original = best_semi
        original.save(work / "semimount-generated.png")
        report["semimountSeconds"] = round(time.perf_counter() - t_sm, 2)
        report["fluxSwapSeconds"] = round(flux_swap_total, 2)
        report["fluxMode"] = last_flux_mode
        report["gate1History"] = gate1_history
        report["gate1BestScore"] = best_score
        if gate1_history and best_score < 7 and not job.get("semimountOnly"):
            last_defects = "; ".join(gate1_history[-1].get("defects") or []) or "semi-mount score below 7/10"
            raise RuntimeError(f"Gate 1 quality guard blocked 3D build ({best_score}/10): {last_defects}")

    if not job.get("generateOpenSourceSemimount"):
        evidence = io.BytesIO(); original.save(evidence, format="PNG")
        verdict = verify_candidate(job_id, lease_id, evidence.getvalue())
        if not verdict["pass"]:
            raise RuntimeError("Step 3 rejected supplied conditioning. Review metal-only image before reconstruction.")
    clean_rgba = pool.prepare_clean_rgba(original)
    clean_rgba.save(work / "processed-0.png")

    # --- Gate 3: Warm TRELLIS.2-4B + crash-isolated PBR GLB bake + 9/10 3D Expert ---
    # Evict FLUX & SAM 2 from CPU RAM before TRELLIS + o_voxel bake so 53 GiB Colab RAM never OOM-kills (-9).
    if hasattr(pool, "release_non_trellis_ram"):
        pool.release_non_trellis_ram()
    glb_path = work / "metal.glb"
    seed = int(job.get("seed", 42))
    max_attempts = 4
    gate2_result: dict[str, Any] = {}

    for attempt in range(max_attempts):
        attempt_seed = seed + attempt * 101
        pipe, t2_swap_s = pool.get_trellis2(str(job.get("modelId") or DEFAULT_TRELLIS_MODEL), save_stage)
        report["trellisSwapSeconds"] = t2_swap_s
        save_stage(f"Gate 3: TRELLIS.2 ({requested_pipe}) 3D build (attempt {attempt + 1}/{max_attempts})...")
        t_inf = time.perf_counter()
        with torch.inference_mode():
            mesh = pipe.run(clean_rgba, seed=attempt_seed, pipeline_type=requested_pipe, preprocess_image=False)[0]
        torch.cuda.synchronize()
        report["inferenceSeconds"] = round(time.perf_counter() - t_inf, 2)

        # Offload TRELLIS.2 and free live mesh tensors BEFORE spawning o_voxel bake subprocess
        pool.offload_all()
        mesh.simplify(16777216)
        bake_pt = save_bake_input(mesh, work)
        del mesh
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

        t_post = time.perf_counter()
        save_stage("Gate 3: baking PBR GLB mesh (crash-isolated subprocess)...")
        fb = bake_glb_isolated(bake_pt, glb_path, int(job.get("decimationTarget", 60000)), int(job.get("textureSize", 1024)), save_stage)
        if fb:
            report["postprocessFallback"] = fb
        report["postprocessSeconds"] = round(time.perf_counter() - t_post, 2)

        gate2_result = validate_jewelry_mesh_integrity(glb_path, category=item_category, sub_type=item_subtype, shank_style=str(job.get("shankStyle") or ""))
        save_stage(f"Gate 3: 9/10 expert inspecting 3D metal from four angles ({attempt + 1}/{max_attempts})...")
        proof = render_metal_contact_sheet(glb_path, work / f"metal-proof-{attempt + 1}.png")
        mesh_sha = hashlib.sha256(glb_path.read_bytes()).hexdigest()
        metal_payload = {
            "action": "verify_metal_3d",
            "jobId": job_id,
            "leaseId": lease_id,
            "sha256": mesh_sha,
            "render": base64.b64encode(proof.read_bytes()).decode("ascii"),
            "report": gate2_result,
        }
        metal_verdict: dict[str, Any] = {}
        for v_retry in range(2):
            try:
                metal_verdict = post_api(metal_payload, timeout=110).get("verdict") or {}
                break
            except urllib.error.HTTPError as exc:
                if v_retry or exc.code not in (429, 500, 502, 503, 504):
                    raise
                time.sleep(5)
        report.setdefault("metalAttempts", []).append({"attempt":attempt+1,"seed":attempt_seed,"inferenceSeconds":report["inferenceSeconds"],"postprocessSeconds":report["postprocessSeconds"],"integrity":gate2_result,"vision":metal_verdict})
        if gate2_result["pass"] and metal_verdict.get("pass"):
            break
        if attempt + 1 >= max_attempts:
            raise RuntimeError(f"Gate 3 rejected 3D metal after {max_attempts} attempts (requires 9/10): " + "; ".join(gate2_result["defects"] + metal_verdict.get("defects", [])))
        if metal_verdict.get("retryStage") in ("needs_input", "analysis"):
            raise RuntimeError("Gate 3 requires better source evidence or corrected analysis: " + str(metal_verdict.get("correction", "")))
        if metal_verdict.get("retryStage") == "semimount":
            save_stage("Gate 3 diagnosis: regenerating improved FLUX metal image before retrying TRELLIS.2...")
            correction = str(metal_verdict.get("correction") or "Preserve original settings and open baskets")[:1400]
            correction_photo = raw_original
            if job.get("isSemimount"):
                url = f"{VERCEL_URL}/api/assets/{job['sessionId']}/reference.png"
                with urllib.request.urlopen(url, timeout=60) as response:
                    correction_photo = Image.open(io.BytesIO(response.read())).convert("RGB")
            revised, _, _ = run_flux_edit(pool, correction_photo, correction, BASE_FLUX_MODEL, attempt_seed + 307, save_stage)
            buf = io.BytesIO(); revised.save(buf, format="PNG")
            check = verify_candidate(job_id, lease_id, buf.getvalue(), correction)
            if not check["pass"]:
                raise RuntimeError("Upstream semi-mount correction did not pass. Reconstruction stopped.")
            clean_rgba = pool.prepare_clean_rgba(revised)
            clean_rgba.save(work / "processed-0.png")
        save_stage(f"Gate 3 retry ({attempt + 2}/{max_attempts}): {'; '.join(gate2_result['defects'] + metal_verdict.get('defects', []))[:160]}")

    glb_bytes = glb_path.read_bytes()
    sha = hashlib.sha256(glb_bytes).hexdigest()
    t_up = time.perf_counter()
    save_stage(f"Uploading {len(glb_bytes)/1e6:.1f} MB GLB (fast parallel chunks)...")
    chunk_count, chunk_size_used = upload_glb_parallel(job_id, lease_id, glb_bytes)
    report["uploadSeconds"] = round(time.perf_counter() - t_up, 2)
    report["chunkCount"] = chunk_count
    report["chunkSizeBytes"] = chunk_size_used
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
    print(
        f"<<< Completed job {job_id[:8]} in {report['totalSeconds']}s "
        f"(G1={report.get('semimountSeconds', 0)}s/{report.get('fluxMode', '-')}, "
        f"T2={report.get('inferenceSeconds', 0)}s, bake={report.get('postprocessSeconds', 0)}s, "
        f"up={report['uploadSeconds']}s/{chunk_count}x{chunk_size_used // 1000}KB, "
        f"{len(glb_bytes)/1e6:.2f} MB GLB)",
        flush=True,
    )


def main() -> None:
    if not BRIDGE_TOKEN:
        raise RuntimeError("JEWEL_BRIDGE_TOKEN is not set.")
    ensure_hf_token_from_file()

    pool = WarmModelPool()

    def notify_boot(msg: str) -> None:
        print(f"[BOOT] {msg}", flush=True)
        try:
            post_api({"action": "heartbeat", "stage": msg[:195]}, timeout=20)
        except Exception:
            pass

    if PREWARM_ENABLED:
        try:
            pool.prewarm(notify_boot)
        except Exception as pw_exc:
            print(f"[PREWARM WARN] Startup pre-warm skipped ({pw_exc}); models will load on first upload.", flush=True)

    post_api({"action": "heartbeat", "stage": "Colab L4 WARM DAEMON ONLINE — fast 60-90s builds ready!"}, timeout=20)
    print(f"\n✅ JEWEL WARM L4 DAEMON IS ON! Connected to {VERCEL_URL} (poll={POLL_SECONDS}s)", flush=True)
    print("   Models are pre-warmed in RAM/GPU (~60-90s per build). Click Stop (■) to turn OFF.\n", flush=True)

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
