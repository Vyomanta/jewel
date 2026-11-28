"""Fast FLUX.2-only evaluation on the connected Colab L4 notebook via official colab-mcp.

Loads black-forest-labs/FLUX.2-klein-4B ONCE on Colab L4, runs all rings from
artifacts/flux2-prompt-eval/2026-11-27/prompts.json with their Vision-authored
prompts, and pulls back the diamond-less metal semi-mount PNGs for visual audit.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import sys
import webbrowser
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from colab_mcp.websocket_server import ColabWebSocketServer
from mcp import ClientSession

ROOT = Path(__file__).resolve().parents[2]
EVAL_DIR = Path(sys.argv[4]) if len(sys.argv) > 4 else (ROOT / "artifacts/flux2-prompt-eval/2026-11-27-v2")
PROMPTS_JSON = EVAL_DIR / "prompts.json"
PREFIX = "JEWEL_FLUX_EVAL:"


def parse_tool_result(res) -> dict:
    if getattr(res, "structuredContent", None) is not None:
        return res.structuredContent
    return json.loads(res.content[0].text)


def extract_prefixed_json(res) -> dict:
    for o in res.get("outputs") or []:
        text = "".join(o.get("text", [])) if isinstance(o, dict) and "text" in o else ""
        for line in text.splitlines():
            if line.startswith(PREFIX):
                return json.loads(line[len(PREFIX):])
    raise RuntimeError("No prefixed output found in cell result: " + json.dumps(res)[-1800:])


async def run_cell(session: ClientSession, cell_id: str, code: str) -> dict:
    await session.call_tool("update_cell", {"cellId": cell_id, "content": code})
    res = parse_tool_result(await session.call_tool("run_code_cell", {"cellId": cell_id}))
    for o in res.get("outputs") or []:
        if isinstance(o, dict) and o.get("output_type") == "error":
            raise RuntimeError(f"Colab error: {o.get('ename')}: {o.get('evalue')}\n" + "\n".join(o.get("traceback", [])[-8:]))
    return res


async def main() -> None:
    url_arg = sys.argv[1]
    model_id = sys.argv[2] if len(sys.argv) > 2 else "black-forest-labs/FLUX.2-klein-4B"
    pre_clean = (sys.argv[3].lower() != "false") if len(sys.argv) > 3 else True
    items = json.loads(PROMPTS_JSON.read_text(encoding="utf-8"))

    parsed = urlsplit(url_arg)
    clean_url = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, parsed.query, ""))

    async with ColabWebSocketServer() as server:
        connect_url = urlunsplit(
            (parsed.scheme, parsed.netloc, parsed.path, parsed.query, f"mcpProxyToken={server.token}&mcpProxyPort={server.port}")
        )
        print(f"OPEN_CONNECT_URL: {connect_url}", flush=True)
        webbrowser.open_new(connect_url)
        async with ClientSession(
            server.read_stream, server.write_stream, read_timeout_seconds=timedelta(seconds=600)
        ) as session:
            await session.initialize()
            cells = parse_tool_result(await session.call_tool("get_cells", {"includeOutputs": False}))["cells"]
            cell_id = cells[-1]["id"]

            # 1. Sync trellis2_conditioning.py + restore env if needed + check GPU
            cond_b64 = base64.b64encode((ROOT / "scripts/colab/trellis2_conditioning.py").read_bytes()).decode("ascii")
            setup_code = f"""
import base64, json, subprocess, sys
from pathlib import Path

env_py = Path('/content/jewel-trellis2-env/bin/python')
tar_path = Path('/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz')
if not env_py.is_file() and tar_path.is_file():
    subprocess.run(['tar', '-xzf', str(tar_path), '-C', '/content'], check=True)

tools = Path('/content/jewel-trellis2-tools')
tools.mkdir(parents=True, exist_ok=True)
(tools / 'trellis2_conditioning.py').write_bytes(base64.b64decode({cond_b64!r}))
Path('/content/flux_eval').mkdir(parents=True, exist_ok=True)
print({PREFIX!r} + json.dumps({{'env_py': str(env_py), 'exists': env_py.is_file()}}))
"""
            setup_res = extract_prefixed_json(await run_cell(session, cell_id, setup_code))
            print("Colab setup:", setup_res, flush=True)

            # 2. Upload all input images + prompts into /content/flux_eval/
            payload = []
            for item in items:
                img_path = Path(item["image"])
                if not img_path.is_absolute():
                    img_path = ROOT / img_path
                payload.append({
                    "ring": item["ring"],
                    "prompt": item["prompt"],
                    "image_b64": base64.b64encode(img_path.read_bytes()).decode("ascii"),
                })

            for idx, entry in enumerate(payload):
                upload_code = f"""
import base64, json
from pathlib import Path
d = Path('/content/flux_eval')
(d / {f'{entry["ring"]}_in.jpg'!r}).write_bytes(base64.b64decode({entry['image_b64']!r}))
(d / {f'{entry["ring"]}_prompt.txt'!r}).write_text({entry['prompt']!r}, encoding='utf-8')
print({PREFIX!r} + json.dumps({{'uploaded': {entry['ring']!r}, 'idx': {idx}}}))
"""
                up_res = extract_prefixed_json(await run_cell(session, cell_id, upload_code))
                print("Uploaded:", up_res, flush=True)

            # 3. Run FLUX.2-klein once across all 3 rings in the isolated Python 3.10 CUDA env
            rings_list = [e["ring"] for e in payload]
            runner_script = f"""
import gc, importlib, io, json, os, subprocess, sys, time
from pathlib import Path

os.environ['HF_HOME'] = '/content/hf-cache'
os.environ['HUGGINGFACE_HUB_CACHE'] = '/content/hf-cache/hub'
os.environ['PYTORCH_CUDA_ALLOC_CONF'] = 'expandable_segments:True'
sys.path.insert(0, '/content/jewel-trellis2-tools')

import numpy as np
import torch
from PIL import Image
from trellis2_conditioning import center_pad_rgba, rescue_blurry_ring_alpha, strip_bottom_drop_shadow

pre_clean = {pre_clean!r}
if pre_clean:
    try:
        import rembg
    except ImportError:
        subprocess.run([sys.executable, '-m', 'pip', 'install', '--quiet', 'rembg', 'onnxruntime'], check=True)
        importlib.invalidate_caches()
        import rembg

try:
    from diffusers import Flux2KleinPipeline
except ImportError:
    subprocess.run([sys.executable, '-m', 'pip', 'install', '--no-deps', '--quiet', '--upgrade', 'diffusers', 'accelerate', 'sentencepiece'], check=False)
    importlib.invalidate_caches()
    try:
        from diffusers import Flux2KleinPipeline
    except ImportError:
        subprocess.run([sys.executable, '-m', 'pip', 'install', '--no-deps', '--quiet', 'https://github.com/huggingface/diffusers/archive/refs/heads/main.zip'], check=True)
        importlib.invalidate_caches()
        from diffusers import Flux2KleinPipeline

def pre_clean_to_white(img: Image.Image) -> Image.Image:
    rgb = img.convert('RGB')
    try:
        sess = rembg.new_session('isnet-general-use')
    except Exception:
        sess = rembg.new_session('u2net')
    removed = rembg.remove(rgb, session=sess)
    rgba = rescue_blurry_ring_alpha(rgb, removed)
    rgba = strip_bottom_drop_shadow(rgba)
    rgba = center_pad_rgba(rgba, target_size=1024, margin_ratio=0.08)
    white = Image.new('RGB', rgba.size, (255, 255, 255))
    white.paste(rgba, mask=rgba.getchannel('A'))
    return white

model_id = {model_id!r}
rings = {rings_list!r}
d = Path('/content/flux_eval')

major, _ = torch.cuda.get_device_capability(0)
dtype = torch.bfloat16 if major >= 8 else torch.float16
t0 = time.perf_counter()
pipe = Flux2KleinPipeline.from_pretrained(model_id, torch_dtype=dtype)
pipe.enable_model_cpu_offload()
load_s = round(time.perf_counter() - t0, 2)

is_base = 'base' in model_id.lower()
steps = 28 if is_base else 4
guidance = 4.0 if is_base else 1.0

summary = []
for ring in rings:
    orig = Image.open(d / f'{{ring}}_in.jpg')
    prompt = (d / f'{{ring}}_prompt.txt').read_text(encoding='utf-8')
    modes = [('whitebg', pre_clean_to_white(orig))] if pre_clean else [('raw', orig.convert('RGB'))]
    for mode_name, rgb_in in modes:
        rgb_in.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        w = max(512, (rgb_in.width // 16) * 16)
        h = max(512, (rgb_in.height // 16) * 16)
        if (w, h) != rgb_in.size:
            rgb_in = rgb_in.resize((w, h), Image.Resampling.LANCZOS)
        t1 = time.perf_counter()
        gen = torch.Generator(device='cuda').manual_seed(42)
        with torch.inference_mode():
            out = pipe(
                prompt=prompt,
                image=rgb_in,
                height=h,
                width=w,
                num_inference_steps=steps,
                guidance_scale=guidance,
                generator=gen,
            ).images[0]
        dur = round(time.perf_counter() - t1, 2)
        out.save(d / f'{{ring}}_semimount_{{mode_name}}.png')
        summary.append({{'ring': ring, 'mode': mode_name, 'seconds': dur, 'size': [out.width, out.height]}})

del pipe
gc.collect()
torch.cuda.empty_cache()
print('SUMMARY_JSON:' + json.dumps({{'model': model_id, 'loadSeconds': load_s, 'preClean': pre_clean, 'results': summary}}))
"""
            run_code = f"""
import json, subprocess
from pathlib import Path

script = Path('/content/flux_eval/run_batch.py')
script.write_text({runner_script!r}, encoding='utf-8')
env_py = Path('/content/jewel-trellis2-env/bin/python')
py = str(env_py) if env_py.is_file() else 'python3'
proc = subprocess.run([py, str(script)], capture_output=True, text=True)
if proc.returncode != 0:
    raise RuntimeError((proc.stderr or proc.stdout)[-2500:])
summary = None
for line in proc.stdout.splitlines():
    if line.startswith('SUMMARY_JSON:'):
        summary = json.loads(line[len('SUMMARY_JSON:'):])
print({PREFIX!r} + json.dumps({{'ok': True, 'summary': summary, 'tail': proc.stdout[-500:]}}))
"""
            print(f"Running {model_id} (pre_clean={pre_clean}) across {len(rings_list)} rings on Colab L4...", flush=True)
            run_res = extract_prefixed_json(await run_cell(session, cell_id, run_code))
            print("Run complete:", json.dumps(run_res["summary"], indent=2), flush=True)

            # 4. Pull back all generated semi-mount PNGs in safe 200KB chunks (avoids 1MB WS frame limit)
            dl_modes = ["whitebg"] if pre_clean else ["raw"]
            for ring in rings_list:
                for mode_name in dl_modes:
                    buf = bytearray()
                    offset = 0
                    while True:
                        dl_code = f"""
import base64, json
from pathlib import Path
data = Path('/content/flux_eval/{ring}_semimount_{mode_name}.png').read_bytes()
chunk = data[{offset}:{offset + 200000}]
print({PREFIX!r} + json.dumps({{'total': len(data), 'offset': {offset}, 'b64': base64.b64encode(chunk).decode('ascii')}}))
"""
                        dl_res = extract_prefixed_json(await run_cell(session, cell_id, dl_code))
                        chunk = base64.b64decode(dl_res["b64"])
                        buf.extend(chunk)
                        offset += len(chunk)
                        if offset >= dl_res["total"] or not chunk:
                            break
                    out_path = EVAL_DIR / f"{ring}_flux2_{mode_name}.png"
                    out_path.write_bytes(bytes(buf))
                    print(f"Saved {out_path} ({len(buf)} bytes)", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
