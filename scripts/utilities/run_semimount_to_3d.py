"""Run TRELLIS.2 (1024_cascade PBR) on our verified 9-9.5/10 FLUX.2 hollow semi-mounts via Colab L4."""
from __future__ import annotations

import asyncio
import base64
import json
import sys
import webbrowser
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from colab_mcp.websocket_server import ColabWebSocketServer
from mcp import ClientSession

ROOT = Path(__file__).resolve().parents[2]
OUT_ROOT = ROOT / "artifacts/full-4gate-run/2026-11-27"
PREFIX = "JEWEL_T2:"

TARGETS = [
    {
        "name": "02_halo_oval_pave",
        "original": OUT_ROOT / "02_halo_oval_pave/01_original.jpg",
        "semimount": OUT_ROOT / "02_halo_oval_pave/02_semimount_gate1.png",
    },
    {
        "name": "01_classic_round_solitaire",
        "original": OUT_ROOT / "01_classic_round_solitaire/01_original.jpg",
        "semimount": OUT_ROOT / "01_classic_round_solitaire/02_semimount_gate1.png",
    },
    {
        "name": "ring_diamond_halo_oval_grace",
        "original": OUT_ROOT / "ring_diamond_halo_oval_grace/01_original.jpg",
        "semimount": OUT_ROOT / "ring_diamond_halo_oval_grace/02_semimount_gate1.png",
    },
]


def parse_tool_result(res) -> dict:
    if getattr(res, "structuredContent", None) is not None:
        return res.structuredContent
    return json.loads(res.content[0].text)


def extract_json(res) -> dict:
    for o in res.get("outputs") or []:
        text = "".join(o.get("text", [])) if isinstance(o, dict) and "text" in o else ""
        for line in text.splitlines():
            if line.startswith(PREFIX):
                return json.loads(line[len(PREFIX):])
    raise RuntimeError("No prefixed output: " + json.dumps(res)[-1800:])


async def run_cell(session: ClientSession, cell_id: str, code: str) -> dict:
    await session.call_tool("update_cell", {"cellId": cell_id, "content": code})
    res = parse_tool_result(await session.call_tool("run_code_cell", {"cellId": cell_id}))
    for o in res.get("outputs") or []:
        if isinstance(o, dict) and o.get("output_type") == "error":
            raise RuntimeError(f"Colab error: {o.get('ename')}: {o.get('evalue')}\n" + "\n".join(o.get("traceback", [])[-8:]))
    return res


async def main() -> None:
    url_arg = sys.argv[1]
    parsed = urlsplit(url_arg)
    OUT_ROOT.mkdir(parents=True, exist_ok=True)

    async with ColabWebSocketServer() as server:
        connect_url = urlunsplit(
            (parsed.scheme, parsed.netloc, parsed.path, parsed.query, f"mcpProxyToken={server.token}&mcpProxyPort={server.port}")
        )
        print(f"OPEN_CONNECT_URL: {connect_url}", flush=True)
        webbrowser.open_new(connect_url)
        async with ClientSession(
            server.read_stream, server.write_stream, read_timeout_seconds=timedelta(seconds=900)
        ) as session:
            await session.initialize()
            cells = parse_tool_result(await session.call_tool("get_cells", {"includeOutputs": False}))["cells"]
            cell_id = cells[-1]["id"]

            # 1. Sync worker + conditioning scripts & restore TRELLIS.2 env from Drive if needed
            cond_b64 = base64.b64encode((ROOT / "scripts/colab/trellis2_conditioning.py").read_bytes()).decode("ascii")
            work_b64 = base64.b64encode((ROOT / "scripts/colab/trellis2_worker.py").read_bytes()).decode("ascii")
            setup_code = f"""
import base64, json, os, subprocess
from pathlib import Path

env_py = Path('/content/jewel-trellis2-env/bin/python')
tar_path = Path('/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz')
if not env_py.is_file():
    if not Path('/content/drive/MyDrive').is_dir():
        from google.colab import drive
        drive.mount('/content/drive')
    if tar_path.is_file():
        subprocess.run(['tar', '-xzf', str(tar_path), '-C', '/content'], check=True)

if not Path('/content/TRELLIS.2').is_dir():
    subprocess.run(['git', 'clone', '--depth', '1', 'https://github.com/microsoft/TRELLIS.2.git', '/content/TRELLIS.2'], check=True)

tools = Path('/content/jewel-trellis2-tools')
tools.mkdir(parents=True, exist_ok=True)
(tools / 'trellis2_conditioning.py').write_bytes(base64.b64decode({cond_b64!r}))
(tools / 'trellis2_worker.py').write_bytes(base64.b64decode({work_b64!r}))

hf_tok = None
try:
    from google.colab import userdata
    hf_tok = userdata.get('HF_TOKEN')
except Exception:
    pass
if hf_tok:
    Path('/content/.hf_token').write_text(hf_tok.strip(), encoding='utf-8')

print({PREFIX!r} + json.dumps({{'env_ready': env_py.is_file(), 'has_hf_token': bool(hf_tok)}}))
"""
            setup_res = extract_json(await run_cell(session, cell_id, setup_code))
            print("Setup:", setup_res, flush=True)
            if not setup_res.get("env_ready"):
                raise RuntimeError("TRELLIS.2 env not found at /content/jewel-trellis2-env/bin/python even after Drive check.")

            # 2. Run each semi-mount through TRELLIS.2 1024_cascade PBR and pull metal.glb in safe chunks
            for target in TARGETS:
                name = target["name"]
                sm_bytes = target["semimount"].read_bytes()
                out_dir = OUT_ROOT / name
                out_dir.mkdir(parents=True, exist_ok=True)
                (out_dir / "semimount.png").write_bytes(sm_bytes)

                # Upload semi-mount PNG in chunks if > 400KB
                sm_b64 = base64.b64encode(sm_bytes).decode("ascii")
                init_code = f"""
import json
from pathlib import Path
job_dir = Path('/content/t2_jobs/{name}')
job_dir.mkdir(parents=True, exist_ok=True)
(job_dir / 'original.png').write_bytes(b'')
(job_dir / 'request.json').write_text(json.dumps({{
    'mode': 'single',
    'pipelineType': '1024_cascade',
    'decimationTarget': 100000,
    'textureSize': 1024,
    'seed': 42,
    'generateOpenSourceSemimount': False,
    'enableMeshGate': True,
}}), encoding='utf-8')
print({PREFIX!r} + json.dumps({{'init': {name!r}}}))
"""
                extract_json(await run_cell(session, cell_id, init_code))
                for pos in range(0, len(sm_b64), 250000):
                    part = sm_b64[pos:pos + 250000]
                    up_code = f"""
import base64, json
from pathlib import Path
with open('/content/t2_jobs/{name}/original.png', 'ab') as f:
    f.write(base64.b64decode({part!r}))
print({PREFIX!r} + json.dumps({{'pos': {pos}}}))
"""
                    extract_json(await run_cell(session, cell_id, up_code))

                print(f"Running TRELLIS.2 1024_cascade PBR on {name}...", flush=True)
                run_code = f"""
import json, os, subprocess
from pathlib import Path
env = os.environ.copy()
tok_file = Path('/content/.hf_token')
if tok_file.is_file():
    env['HF_TOKEN'] = tok_file.read_text(encoding='utf-8').strip()
env['PYTHONPATH'] = '/content/TRELLIS.2:/content/jewel-trellis2-tools'
env['CUDA_HOME'] = '/content/jewel-trellis2-env'
env['PATH'] = '/content/jewel-trellis2-env/bin:' + env.get('PATH', '')
env['LD_LIBRARY_PATH'] = '/content/jewel-trellis2-env/lib:' + env.get('LD_LIBRARY_PATH', '')
env['U2NET_HOME'] = '/content/drive/MyDrive/Jewel_Trellis2_Cache/rembg'
proc = subprocess.run(
    ['/content/jewel-trellis2-env/bin/python', '/content/jewel-trellis2-tools/trellis2_worker.py', '/content/t2_jobs/{name}'],
    capture_output=True, text=True, env=env,
)
if proc.returncode != 0:
    raise RuntimeError((proc.stderr or proc.stdout)[-2500:])
res = json.loads(Path('/content/t2_jobs/{name}/result.json').read_text(encoding='utf-8'))
print({PREFIX!r} + json.dumps(res))
"""
                report = extract_json(await run_cell(session, cell_id, run_code))
                (out_dir / "gate2_result.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
                g2 = report.get("meshIntegrityGate") or {}
                print(
                    f"Completed {name}: {report.get('inferenceSeconds')}s inf, {report.get('vertices')} verts, "
                    f"{report.get('faces')} faces, components={report.get('components')}, Gate2 pass={g2.get('pass')}",
                    flush=True,
                )

                # Pull metal.glb in safe 180KB chunks
                buf = bytearray()
                offset = 0
                while True:
                    dl_code = f"""
import base64, json
from pathlib import Path
data = Path('/content/t2_jobs/{name}/metal.glb').read_bytes()
chunk = data[{offset}:{offset + 180000}]
print({PREFIX!r} + json.dumps({{'total': len(data), 'offset': {offset}, 'b64': base64.b64encode(chunk).decode('ascii')}}))
"""
                    dl = extract_json(await run_cell(session, cell_id, dl_code))
                    chunk = base64.b64decode(dl["b64"])
                    buf.extend(chunk)
                    offset += len(chunk)
                    if offset >= dl["total"] or not chunk:
                        break
                glb_path = out_dir / "03_metal_hollow.glb"
                glb_path.write_bytes(bytes(buf))
                print(f"Saved {glb_path} ({len(buf) / (1024*1024):.2f} MB)", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
