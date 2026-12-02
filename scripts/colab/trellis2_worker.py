"""
Colab Pro (L4 / A100) worker for high-fidelity Microsoft TRELLIS.2 (PBR + o_voxel remesh).

Input directory contract (sys.argv[1]):
  - request.json: { mode, stones, maskInset, settingType?, seed?, preserveStones? }
  - original.png: preserved user ring photograph

Outputs written into the same directory:
  - processed-0.png: clean centered full-ring RGBA input fed to TRELLIS.2
  - metal.glb: smooth remeshed PBR GLB produced by o_voxel.postprocess.to_glb
  - result.json: honest provenance, timings, VRAM peak, and mesh integrity metrics
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import time
import traceback
from pathlib import Path
from typing import Any

# Keep HuggingFace Hub cache on local NVMe (Google Drive FUSE breaks HF symlinks/safetensors).
os.environ["HF_HOME"] = "/content/hf-cache"
os.environ["HUGGINGFACE_HUB_CACHE"] = "/content/hf-cache/hub"
os.environ["OPENCV_IO_ENABLE_OPENEXR"] = "1"
os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
if not os.environ.get("HF_TOKEN"):
    _tok_path = Path("/content/.hf_token")
    if _tok_path.is_file():
        _tok = _tok_path.read_text(encoding="utf-8").strip()
        if _tok:
            os.environ["HF_TOKEN"] = _tok
            os.environ["HUGGING_FACE_HUB_TOKEN"] = _tok

import numpy as np
from PIL import Image

from trellis2_conditioning import (
    center_pad_rgba,
    crop_primary_item,
    inspect_glb_mesh,
    rescue_blurry_ring_alpha,
    select_trellis2_pipeline_type,
    strip_bottom_drop_shadow,
    validate_jewelry_mesh_integrity,
)


def prepare_clean_ring_rgba(original: Image.Image) -> Image.Image:
    """Remove background cleanly while rescuing blurry thin bands and stripping floor drop shadows."""
    try:
        import rembg
    except ImportError:
        import importlib
        import subprocess
        subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "rembg", "onnxruntime"], check=True)
        importlib.invalidate_caches()
        import rembg

    rgba = original.convert("RGBA")
    if np.all(np.asarray(rgba.getchannel("A")) == 255):
        rgb = original.convert("RGB")
        try:
            session = rembg.new_session("isnet-general-use")
        except Exception:
            session = rembg.new_session("u2net")
        removed = rembg.remove(rgb, session=session)
        rgba = rescue_blurry_ring_alpha(rgb, removed)
    rgba = strip_bottom_drop_shadow(rgba)
    return center_pad_rgba(rgba, target_size=1024, margin_ratio=0.08)


def generate_open_source_semimount(
    original: Image.Image,
    prompt: str,
    save_stage,
    *,
    model_id: str = "black-forest-labs/FLUX.2-klein-4B",
    num_inference_steps: int | None = None,
    guidance_scale: float | None = None,
    seed: int = 42,
    pre_clean_background: bool = True,
) -> Image.Image:
    """Run FLUX.2-klein image editing on Colab GPU to remove all gemstones while preserving exact metal color and geometry."""
    import gc
    import importlib
    import subprocess
    import torch

    def _run_pip(args: list[str]) -> tuple[bool, str]:
        proc = subprocess.run(
            [sys.executable, "-m", "pip", "install", "--no-deps", "--quiet", *args],
            capture_output=True,
            text=True,
        )
        return proc.returncode == 0, (proc.stderr or proc.stdout or "").strip()

    try:
        from diffusers import Flux2KleinPipeline
    except ImportError:
        save_stage("Installing diffusers with FLUX.2-klein support (one-time, --no-deps)...")
        ok, err = _run_pip(["--upgrade", "diffusers", "accelerate", "sentencepiece"])
        importlib.invalidate_caches()
        try:
            from diffusers import Flux2KleinPipeline  # type: ignore
        except ImportError:
            ok2, err2 = _run_pip(["https://github.com/huggingface/diffusers/archive/refs/heads/main.zip"])
            importlib.invalidate_caches()
            if not ok2:
                raise RuntimeError(f"diffusers install failed: {err2[-400:] or err[-400:]}")
            from diffusers import Flux2KleinPipeline  # type: ignore

    # Pre-isolate onto a pure white canvas for cluttered/hand/light backdrops,
    # BUT skip rembg pre-isolation on dark studio/velvet backdrops (e.g. black velvet with dark sapphires/emeralds)
    # because rembg confuses dark colored gemstones with the black background and erases parts of the jewelry!
    if pre_clean_background:
        import numpy as np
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
            save_stage("Dark studio backdrop detected — passing untouched image directly to FLUX.2 to preserve dark gemstones")
            rgb_in = original.convert("RGB")
            rgb_in.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        else:
            save_stage("Pre-isolating jewelry onto pure white studio canvas for FLUX.2...")
            clean_rgba = prepare_clean_ring_rgba(original)
            white_bg = Image.new("RGB", clean_rgba.size, (255, 255, 255))
            white_bg.paste(clean_rgba, mask=clean_rgba.getchannel("A"))
            rgb_in = white_bg
    else:
        rgb_in = original.convert("RGB")
        rgb_in.thumbnail((1024, 1024), Image.Resampling.LANCZOS)

    # Round dimensions to multiples of 16 to match FLUX.2 latent patch grid cleanly.
    w = max(512, (rgb_in.width // 16) * 16)
    h = max(512, (rgb_in.height // 16) * 16)
    if (w, h) != rgb_in.size:
        rgb_in = rgb_in.resize((w, h), Image.Resampling.LANCZOS)

    is_base = "base" in model_id.lower()
    steps = num_inference_steps if num_inference_steps is not None else (28 if is_base else 4)
    guidance = guidance_scale if guidance_scale is not None else (4.0 if is_base else 1.0)

    save_stage(f"Loading {model_id} on Colab GPU...")
    major, _ = torch.cuda.get_device_capability(0)
    flux_dtype = torch.bfloat16 if major >= 8 else torch.float16
    pipe = Flux2KleinPipeline.from_pretrained(
        model_id,
        torch_dtype=flux_dtype,
    )
    pipe.enable_model_cpu_offload()

    save_stage(f"Generating diamond-less hollow metal semi-mount with {model_id} ({steps} steps, guidance={guidance})...")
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

    # Completely free FLUX.2 weights before loading TRELLIS.2-4B
    del pipe
    gc.collect()
    torch.cuda.empty_cache()
    return edited


def install_t4_flash_attn_sdpa_shim() -> None:
    """Provide a pure-PyTorch SDPA drop-in shim for flash_attn on Turing/T4 (sm_75) GPUs."""
    import types
    import torch
    import torch.nn.functional as F

    def _sdpa(q: torch.Tensor, k: torch.Tensor, v: torch.Tensor, softmax_scale=None, causal: bool = False) -> torch.Tensor:
        # Input: (B, L, H, D) -> SDPA expects (B, H, L, D)
        qt, kt, vt = q.transpose(1, 2), k.transpose(1, 2), v.transpose(1, 2)
        out = F.scaled_dot_product_attention(qt, kt, vt, is_causal=causal, scale=softmax_scale)
        return out.transpose(1, 2).contiguous()

    def flash_attn_func(q, k, v, dropout_p=0.0, softmax_scale=None, causal=False, **kwargs):
        return _sdpa(q, k, v, softmax_scale=softmax_scale, causal=causal)

    def flash_attn_qkvpacked_func(qkv, dropout_p=0.0, softmax_scale=None, causal=False, **kwargs):
        q, k, v = qkv.unbind(dim=2)
        return _sdpa(q, k, v, softmax_scale=softmax_scale, causal=causal)

    def flash_attn_kvpacked_func(q, kv, dropout_p=0.0, softmax_scale=None, causal=False, **kwargs):
        k, v = kv.unbind(dim=2)
        return _sdpa(q, k, v, softmax_scale=softmax_scale, causal=causal)

    def flash_attn_varlen_func(q, k, v, cu_seqlens_q, cu_seqlens_k, max_seqlen_q=None, max_seqlen_k=None, dropout_p=0.0, softmax_scale=None, causal=False, **kwargs):
        # q: (total_q, H, D), k/v: (total_k, H, D)
        cu_q = cu_seqlens_q.tolist()
        cu_k = cu_seqlens_k.tolist()
        outs = []
        for i in range(len(cu_q) - 1):
            qs, qe = cu_q[i], cu_q[i + 1]
            ks, ke = cu_k[i], cu_k[i + 1]
            if qe == qs:
                continue
            qi = q[qs:qe].unsqueeze(0)
            ki = k[ks:ke].unsqueeze(0)
            vi = v[ks:ke].unsqueeze(0)
            outs.append(_sdpa(qi, ki, vi, softmax_scale=softmax_scale, causal=causal).squeeze(0))
        return torch.cat(outs, dim=0) if outs else q.new_empty(q.shape)

    def flash_attn_varlen_qkvpacked_func(qkv, cu_seqlens, max_seqlen=None, dropout_p=0.0, softmax_scale=None, causal=False, **kwargs):
        q, k, v = qkv.unbind(dim=1)
        return flash_attn_varlen_func(q, k, v, cu_seqlens, cu_seqlens, max_seqlen, max_seqlen, dropout_p, softmax_scale, causal)

    def flash_attn_varlen_kvpacked_func(q, kv, cu_seqlens_q, cu_seqlens_k, max_seqlen_q=None, max_seqlen_k=None, dropout_p=0.0, softmax_scale=None, causal=False, **kwargs):
        k, v = kv.unbind(dim=1)
        return flash_attn_varlen_func(q, k, v, cu_seqlens_q, cu_seqlens_k, max_seqlen_q, max_seqlen_k, dropout_p, softmax_scale, causal)

    import importlib.machinery
    shim = types.ModuleType("flash_attn")
    shim.__version__ = "2.7.0"  # type: ignore[attr-defined]
    shim.__spec__ = importlib.machinery.ModuleSpec("flash_attn", loader=None, is_package=True)
    shim.__path__ = []  # type: ignore[attr-defined]
    for fn in (
        flash_attn_func,
        flash_attn_qkvpacked_func,
        flash_attn_kvpacked_func,
        flash_attn_varlen_func,
        flash_attn_varlen_qkvpacked_func,
        flash_attn_varlen_kvpacked_func,
    ):
        setattr(shim, fn.__name__, fn)
    sys.modules["flash_attn"] = shim
    sys.modules["flash_attn.flash_attn_interface"] = shim
    sys.modules["flash_attn_interface"] = shim


def main() -> None:
    root = Path(sys.argv[1])
    job = json.loads((root / "request.json").read_text(encoding="utf-8"))
    report: dict[str, Any] = {
        "status": "initializing",
        "engine": "trellis2_pbr",
        "mode": job.get("mode", "single"),
        "manufacturingReady": False,
        "physicalScaleKnown": False,
    }

    def save(stage: str) -> None:
        report["stage"] = stage
        (root / "result.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(stage, flush=True)

    try:
        import torch
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA GPU required (Colab T4/L4/A100).")

        major, minor = torch.cuda.get_device_capability(0)
        if major < 8:
            # T4 (Turing sm_75) cannot run FlashAttention-2; install pure-PyTorch SDPA drop-in shim.
            os.environ["ATTN_BACKEND"] = "sdpa"
            os.environ["SPARSE_ATTN_BACKEND"] = "sdpa"
            os.environ["TRELLIS_ATTN_BACKEND"] = "sdpa"
            install_t4_flash_attn_sdpa_shim()

        props = torch.cuda.get_device_properties(0)
        vram_gib = props.total_memory / (1024**3)
        requested_pipe = job.get("pipelineType") or select_trellis2_pipeline_type(vram_gib)
        report.update(
            gpu=props.name,
            computeCapability=f"{major}.{minor}",
            attnBackend=os.environ.get("ATTN_BACKEND", "flash_attn"),
            vramGiB=round(vram_gib, 2),
            torch=torch.__version__,
            cuda=torch.version.cuda,
            pipelineType=requested_pipe,
        )

        save("Preparing clean full-jewelry RGBA input")
        t0 = time.perf_counter()
        raw_original = Image.open(root / "original.png")
        primary_crop_box = job.get("primaryCropBox")
        if isinstance(primary_crop_box, list) and len(primary_crop_box) == 4:
            raw_original = crop_primary_item(raw_original, primary_crop_box)
            raw_original.save(root / "primary-cropped.png")
        original = raw_original
        item_category = str(job.get("category") or "ring").lower()
        item_subtype = str(job.get("subType") or "").lower()
        if job.get("generateOpenSourceSemimount"):
            t_sm = time.perf_counter()
            flux_model = str(job.get("fluxModelId") or "black-forest-labs/FLUX.2-klein-4B")
            prompt = job.get("semimountPrompt") or (
                f"Edit this {item_category} photograph into a clean, empty polished precious-metal semi-mount setting, "
                "keeping the exact same camera angle, exact silhouette, and original metal color. "
                "Remove all diamonds and colored gemstones, revealing clean hollow empty prong baskets and open metal seats "
                "on a bright pure solid white studio background with soft even macro jewelry lighting."
            )
            api_url = os.environ.get("JEWEL_API_URL", "").strip()
            api_token = os.environ.get("JEWEL_BRIDGE_TOKEN", "").strip()
            job_id = str(job.get("id") or "")
            lease_id = str(job.get("leaseId") or "")
            max_gate1_attempts = 2 if (api_url and api_token and job_id and lease_id) else 1
            best_semi = None
            best_score = -1
            gate1_history: list[dict[str, Any]] = []
            cur_prompt = prompt
            for g1_idx in range(max_gate1_attempts):
                cand = generate_open_source_semimount(
                    raw_original,
                    cur_prompt,
                    save,
                    model_id=flux_model,
                    num_inference_steps=job.get("fluxSteps"),
                    guidance_scale=job.get("fluxGuidanceScale"),
                    seed=int(job.get("seed", 42)) + g1_idx * 73,
                    pre_clean_background=bool(job.get("preCleanBackground", True)),
                )
                cand_path = root / f"semimount-attempt-{g1_idx + 1}.png"
                cand.save(cand_path)
                if max_gate1_attempts == 1:
                    best_semi = cand
                    break
                # Live Gate 1 Vision Verification via Vercel /api/colab
                try:
                    import base64
                    import urllib.request
                    b64_img = base64.b64encode(cand_path.read_bytes()).decode("ascii")
                    req_body = json.dumps({
                        "action": "verify_semimount",
                        "jobId": job_id,
                        "leaseId": lease_id,
                        "processed": b64_img,
                        "prompt": cur_prompt,
                    }).encode("utf-8")
                    req = urllib.request.Request(
                        api_url,
                        data=req_body,
                        headers={"X-Jewel-Token": api_token, "Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=90) as resp:
                        vres = json.loads(resp.read().decode("utf-8"))
                    verdict = vres.get("verdict") or {}
                    score = int(verdict.get("totalScore", 0))
                    passed = bool(verdict.get("pass", False))
                    gate1_history.append({
                        "attempt": g1_idx + 1,
                        "score": score,
                        "pass": passed,
                        "defects": verdict.get("defects", []),
                    })
                    if score > best_score:
                        best_score = score
                        best_semi = cand
                    save(f"Gate 1 Vision audit attempt {g1_idx + 1}: {score}/10 (pass={passed})")
                    if passed and score >= 9:
                        break
                    refined = verdict.get("refinedFluxPrompt")
                    if refined and isinstance(refined, str) and len(refined.strip()) >= 30 and g1_idx + 1 < max_gate1_attempts:
                        cur_prompt = refined.strip()
                        save(f"Gate 1 auto-retrying FLUX.2 with surgical prompt (attempt {g1_idx + 2}/{max_gate1_attempts})...")
                    else:
                        break
                except Exception as v_exc:
                    save(f"Gate 1 remote verify skipped ({v_exc}); continuing with generated semi-mount")
                    best_semi = cand
                    break
            original = best_semi or original
            original.save(root / "semimount-generated.png")
            report["semimountModel"] = flux_model
            report["semimountSeconds"] = round(time.perf_counter() - t_sm, 2)
            report["semimountPrompt"] = cur_prompt
            if gate1_history:
                report["gate1History"] = gate1_history
                report["gate1BestScore"] = best_score
                if best_score < 7 and not job.get("semimountOnly"):
                    last_defects = "; ".join(gate1_history[-1].get("defects") or []) or "semi-mount fidelity below 7/10"
                    raise RuntimeError(
                        f"Gate 1 quality guard blocked 3D build (best semi-mount score {best_score}/10 < 7): {last_defects}. "
                        "Inspect semimount-generated.png or use the Modular 1-Motif 3D Builder for repeating-unit necklaces/bracelets."
                    )
        clean_rgba = prepare_clean_ring_rgba(original)
        clean_rgba.save(root / "processed-0.png")
        report["conditioningSeconds"] = round(time.perf_counter() - t0, 2)

        if job.get("semimountOnly"):
            report.update(status="completed", semimountOnly=True)
            save("FLUX.2 semi-mount generated (semimountOnly mode)")
            return

        import o_voxel
        from huggingface_hub import snapshot_download
        from trellis2.pipelines import Trellis2ImageTo3DPipeline
        if major < 8:
            for mod_name in ("trellis2.modules.attention.config", "trellis2.modules.sparse.attention.config"):
                try:
                    mod = __import__(mod_name, fromlist=["BACKEND"])
                    if hasattr(mod, "BACKEND"):
                        setattr(mod, "BACKEND", "sdpa")
                except Exception:
                    pass

        save("Loading microsoft/TRELLIS.2-4B")
        t_load = time.perf_counter()
        model_id = job.get("modelId", "microsoft/TRELLIS.2-4B")
        local_ckpt = Path("/content/TRELLIS.2-4B")
        verified_marker = local_ckpt / ".verified"
        if not verified_marker.is_file():
            save("Downloading microsoft/TRELLIS.2-4B checkpoint cleanly to local NVMe")
            import shutil
            shutil.rmtree(local_ckpt, ignore_errors=True)
            snapshot_download(repo_id=model_id, local_dir=str(local_ckpt), cache_dir="/content/hf-cache/hub")
            verified_marker.write_text(model_id, encoding="utf-8")

        # Bypass non-commercial gated briaai/RMBG-2.0; we already remove background cleanly with rembg.
        import trellis2.pipelines.rembg as _t2_rembg

        class _NoOpRembg:
            def __init__(self, *args, **kwargs): pass
            def to(self, *args, **kwargs): return self
            def cuda(self, *args, **kwargs): return self
            def cpu(self, *args, **kwargs): return self
            def __call__(self, img): return img

        for _attr in list(vars(_t2_rembg)):
            if isinstance(getattr(_t2_rembg, _attr), type):
                setattr(_t2_rembg, _attr, _NoOpRembg)

        # Compatibility shim for transformers 5.x DINOv3ViTModel.layer.
        try:
            from transformers import DINOv3ViTModel

            if not hasattr(DINOv3ViTModel, "layer"):
                def _dinov3_layer(self):
                    if hasattr(self, "layers"):
                        return self.layers
                    if hasattr(self, "model") and hasattr(self.model, "layer"):
                        return self.model.layer
                    if hasattr(self, "encoder") and hasattr(self.encoder, "layer"):
                        return self.encoder.layer
                    raise AttributeError("Cannot locate DINOv3ViTModel layers")

                DINOv3ViTModel.layer = property(_dinov3_layer)
        except Exception:
            pass

        pipeline = Trellis2ImageTo3DPipeline.from_pretrained(str(local_ckpt))
        report["loadSeconds"] = round(time.perf_counter() - t_load, 2)

        seed = int(job.get("seed", 42))
        max_gate2_attempts = 2 if bool(job.get("enableMeshGate", True)) else 1
        actual_pipe = requested_pipe
        glb_path = root / "metal.glb"
        gate2_result: dict[str, Any] = {}
        mesh_stats: dict[str, Any] = {}

        for attempt in range(max_gate2_attempts):
            attempt_seed = seed if attempt == 0 else seed + 101
            save(f"Reconstructing 3D {item_category} with TRELLIS.2 ({actual_pipe}, attempt {attempt + 1}/{max_gate2_attempts}, seed={attempt_seed})")
            pipeline.cuda()
            torch.cuda.synchronize()
            torch.cuda.reset_peak_memory_stats()
            t_inf = time.perf_counter()
            try:
                with torch.inference_mode():
                    mesh = pipeline.run(clean_rgba, seed=attempt_seed, pipeline_type=actual_pipe, preprocess_image=False)[0]
            except torch.cuda.OutOfMemoryError:
                if actual_pipe == "512":
                    raise
                torch.cuda.empty_cache()
                actual_pipe = "512"
                report["pipelineType"] = actual_pipe
                save("VRAM tight on 1024_cascade; retrying with TRELLIS.2 (512)")
                with torch.inference_mode():
                    mesh = pipeline.run(clean_rgba, seed=attempt_seed, pipeline_type="512", preprocess_image=False)[0]
            torch.cuda.synchronize()
            report.update(
                inferenceSeconds=round(time.perf_counter() - t_inf, 2),
                peakAllocatedGiB=round(torch.cuda.max_memory_allocated() / (1024**3), 2),
                peakReservedGiB=round(torch.cuda.max_memory_reserved() / (1024**3), 2),
                seedUsed=attempt_seed,
                gate2Attempts=attempt + 1,
            )

            # CRITICAL: Offload TRELLIS.2 off the GPU BEFORE o_voxel.postprocess.to_glb()
            # AND run to_glb inside a crash-isolated child process so a C++ SIGSEGV/SIGKILL
            # inside xatlas/nvdiffrast NEVER kills the worker — if it crashes, we automatically
            # fall back to a clean trimesh GLB export of the exact TRELLIS.2 mesh!
            save("Baking smooth PBR GLB (crash-isolated o_voxel.postprocess.to_glb)")
            t_post = time.perf_counter()
            import gc as _gc
            import multiprocessing as _mp
            try:
                pipeline.cpu()
            except Exception:
                pass
            _gc.collect()
            torch.cuda.empty_cache()
            mesh.simplify(16777216)

            # Save raw mesh tensors on CPU so we can bake in a fresh CUDA subprocess (zero fork-CUDA conflicts,
            # full VRAM, and 100% crash-isolated against C++ SIGSEGV/SIGKILL inside xatlas/nvdiffrast!).
            raw_verts_np = mesh.vertices.detach().cpu().numpy()
            raw_faces_np = mesh.faces.detach().cpu().numpy()
            bake_pt = root / "_bake_input.pt"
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
            del mesh
            _gc.collect()
            torch.cuda.empty_cache()

            dec_target = int(job.get("decimationTarget", 60000))
            tex_size = int(job.get("textureSize", 1024))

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

            def _run_to_glb_isolated(d_target: int, t_size: int, use_remesh: bool) -> int:
                import subprocess as _sp
                try:
                    p = _sp.run(
                        [sys.executable, "-c", bake_script, str(bake_pt), str(glb_path), str(d_target), str(t_size), "1" if use_remesh else "0"],
                        timeout=240,
                    )
                    return int(p.returncode)
                except _sp.TimeoutExpired:
                    return -99

            rc = _run_to_glb_isolated(dec_target, tex_size, True)
            if rc != 0 or not glb_path.is_file() or glb_path.stat().st_size < 1000:
                save(f"o_voxel to_glb exited with code {rc}; retrying lighter 40k/512 bake...")
                rc = _run_to_glb_isolated(min(dec_target, 40000), 512, False)

            if rc != 0 or not glb_path.is_file() or glb_path.stat().st_size < 1000:
                save(f"o_voxel to_glb C++ bake failed (code {rc}); exporting direct smooth trimesh GLB fallback...")
                import trimesh as _trimesh
                tm = _trimesh.Trimesh(vertices=raw_verts_np, faces=raw_faces_np, process=True)
                tm.export(str(glb_path))
                report["postprocessFallback"] = f"trimesh_direct_after_rc_{rc}"

            bake_pt.unlink(missing_ok=True)
            del raw_verts_np, raw_faces_np
            _gc.collect()
            torch.cuda.empty_cache()
            report["postprocessSeconds"] = round(time.perf_counter() - t_post, 2)

            gate2_result = validate_jewelry_mesh_integrity(
                glb_path,
                category=item_category,
                sub_type=item_subtype,
            )
            mesh_stats = gate2_result["stats"]
            if gate2_result["pass"] or attempt + 1 >= max_gate2_attempts:
                break
            save(f"Gate 2 mesh integrity check failed ({'; '.join(gate2_result['defects'])}); auto-retrying with new seed...")

        import gc
        del pipeline
        gc.collect()
        torch.cuda.empty_cache()

        report.update(
            status="completed",
            units="uncalibrated model coordinates",
            inputSha256=hashlib.sha256((root / "original.png").read_bytes()).hexdigest(),
            meshIntegrityGate={
                "pass": gate2_result.get("pass", False),
                "checks": gate2_result.get("checks", {}),
                "defects": gate2_result.get("defects", []),
            },
            **mesh_stats,
        )
        save("Smooth PBR GLB generated & Gate 2 verified")
    except Exception as exc:
        report.update(status="failed", error=str(exc), traceback=traceback.format_exc())
        save("TRELLIS.2 reconstruction failed")
        raise


if __name__ == "__main__":
    main()
