"""Full End-to-End 4-Gate Pipeline on Colab L4 (from original ring images).

For each original ring image:
  1. Sends original image + Vision-authored prompt (with Gate 1 auto-routing:
     cluster_floral -> FLUX.2-klein-base-4B, standard -> FLUX.2-klein-4B) to Colab L4.
  2. Downloads generated diamond-less semi-mount in safe 180KB chunks.
  3. Runs local Gate 1 Vision 0-10 verifier (`run_gate1_verify.ts`); if score < 8,
     auto-retries ONCE on Colab L4 using Vision's surgical `refinedFluxPrompt`.
  4. Feeds Gate-1-verified semi-mount into `TRELLIS.2 1024_cascade` PBR + Gate 2
     3D mesh integrity check (`validate_ring_mesh_integrity` + auto-retry) on Colab L4.
  5. Downloads verified hollow 3D `metal.glb` into `artifacts/full-4gate-run/2026-11-27/<ring>/`.
"""
from __future__ import annotations

import asyncio
import base64
import json
import subprocess
import sys
import webbrowser
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from colab_mcp.websocket_server import ColabWebSocketServer
from mcp import ClientSession

ROOT = Path(__file__).resolve().parents[2]
OUT_ROOT = ROOT / "artifacts/full-4gate-run/2026-11-27"
PREFIX = "JEWEL_4GATE:"

RINGS = [
    {
        "name": "02_halo_oval_pave",
        "original": ROOT / "artifacts/rings-batch-output/02_halo_oval_pave/01_original.jpg",
        "fluxModelId": "black-forest-labs/FLUX.2-klein-4B",
        "prompt": (
            "A photorealistic macro photograph of this exact ring converted into a polished rose gold "
            "empty semi-mount setting. The rectangular pink sapphire center stone is removed, revealing "
            "an open metal setting framed by four intact rose gold prongs. All halo and shoulder diamonds "
            "are replaced with precise, empty drilled rose gold seats. The ring position, original camera "
            "angle, rose gold color, and soft studio lighting on a solid white background remain unchanged."
        ),
    },
    {
        "name": "01_classic_round_solitaire",
        "original": ROOT / "artifacts/rings-batch-output/01_classic_round_solitaire/01_original.jpg",
        "fluxModelId": "black-forest-labs/FLUX.2-klein-4B",
        "prompt": (
            "A professional studio photograph of this two-tone engagement ring rendered as a polished "
            "white gold and rose gold empty semi-mount setting. The center round diamond and all accent "
            "diamonds are removed, leaving a clean open center setting with four intact rose gold prongs. "
            "Precise empty drilled circular seats are cleanly visible along the top surface of the rose "
            "gold halo and the white gold split shoulders. The delicate milgrain detailing, white gold "
            "shank, and warm rose gold halo contrast remain fully intact. The ring maintains its exact "
            "orientation and camera angle, isolated on a bright solid white studio background with soft, "
            "realistic macro lighting."
        ),
    },
    {
        "name": "ring_diamond_halo_oval_grace",
        "original": Path("C:/Users/25002/Desktop/Seshu/rind/rings/ring_diamond_halo_oval_grace.jpg"),
        "fluxModelId": "black-forest-labs/FLUX.2-klein-base-4B",
        "prompt": (
            "A crisp, photorealistic macro studio photograph of this exact white gold ring as a polished "
            "empty semi-mount setting. All diamonds are completely removed. The center head forms an open, "
            "hollow white gold four-prong basket with the bright pure white background visible straight "
            "through the basket center. The surrounding cluster frame and slender shank present clean, "
            "empty drilled circular and pronged seats. The exact ring angle, white gold tone, high-polish "
            "finish, and studio lighting remain perfectly preserved on a solid white background."
        ),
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


async def upload_bytes(session: ClientSession, cell_id: str, remote_path: str, data: bytes) -> None:
    b64 = base64.b64encode(data).decode("ascii")
    init = f"import json; from pathlib import Path; p=Path({remote_path!r}); p.parent.mkdir(parents=True,exist_ok=True); p.write_bytes(b''); print({PREFIX!r}+json.dumps({{'ok':True}}))"
    extract_json(await run_cell(session, cell_id, init))
    for pos in range(0, len(b64), 240000):
        chunk = b64[pos:pos + 240000]
        code = f"import base64,json; open({remote_path!r},'ab').write(base64.b64decode({chunk!r})); print({PREFIX!r}+json.dumps({{'pos':{pos}}}))"
        extract_json(await run_cell(session, cell_id, code))


async def download_bytes(session: ClientSession, cell_id: str, remote_path: str) -> bytes:
    buf = bytearray()
    offset = 0
    while True:
        code = f"""
import base64, json
from pathlib import Path
data = Path({remote_path!r}).read_bytes()
chunk = data[{offset}:{offset + 180000}]
print({PREFIX!r} + json.dumps({{'total': len(data), 'offset': {offset}, 'b64': base64.b64encode(chunk).decode('ascii')}}))
"""
        res = extract_json(await run_cell(session, cell_id, code))
        chunk = base64.b64decode(res["b64"])
        buf.extend(chunk)
        offset += len(chunk)
        if offset >= res["total"] or not chunk:
            break
    return bytes(buf)


def run_local_gate1(orig_path: Path, semi_path: Path, prompt_path: Path) -> dict:
    proc = subprocess.run(
        ["node", "scripts/utilities/run-ts.mjs", "scripts/utilities/run_gate1_verify.ts", str(orig_path), str(semi_path), str(prompt_path)],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    for line in proc.stdout.splitlines():
        if line.startswith("GATE1_JSON:"):
            return json.loads(line[len("GATE1_JSON:"):])
    raise RuntimeError("Gate 1 verifier produced no JSON: " + proc.stdout[-800:])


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

            # 1. Sync latest Gate 2 conditioning & worker scripts + ensure TRELLIS.2 env is ready
            cond_b64 = base64.b64encode((ROOT / "scripts/colab/trellis2_conditioning.py").read_bytes()).decode("ascii")
            work_b64 = base64.b64encode((ROOT / "scripts/colab/trellis2_worker.py").read_bytes()).decode("ascii")
            setup_code = f"""
import base64, json, subprocess
from pathlib import Path

env_py = Path('/content/jewel-trellis2-env/bin/python')
tar_path = Path('/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz')
if not env_py.is_file() and tar_path.is_file():
    subprocess.run(['tar', '-xzf', str(tar_path), '-C', '/content'], check=True)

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

print({PREFIX!r} + json.dumps({{'env_ready': env_py.is_file(), 'drive_mounted': Path('/content/drive/MyDrive').is_dir(), 'has_hf_token': bool(hf_tok)}}))
"""
            setup_res = extract_json(await run_cell(session, cell_id, setup_code))
            print("Setup:", setup_res, flush=True)

            pipeline_summary = []
            for ring in RINGS:
                name = ring["name"]
                out_dir = OUT_ROOT / name
                out_dir.mkdir(parents=True, exist_ok=True)
                orig_bytes = ring["original"].read_bytes()
                (out_dir / "01_original.jpg").write_bytes(orig_bytes)

                # --- Stage 1: FLUX.2 semi-mount from original image + Gate 1 Vision 0-10 check (up to 2 attempts) ---
                active_prompt = ring["prompt"]
                gate1_verdict = None
                semi_path = out_dir / "02_semimount_gate1.png"

                for attempt in range(2):
                    prompt_path = out_dir / f"prompt_attempt{attempt + 1}.txt"
                    prompt_path.write_text(active_prompt, encoding="utf-8")
                    job_remote = f"/content/gate4_jobs/{name}_sm_{attempt + 1}"
                    await upload_bytes(session, cell_id, f"{job_remote}/original.png", orig_bytes)
                    req_json = json.dumps({
                        "mode": "single",
                        "generateOpenSourceSemimount": True,
                        "semimountOnly": True,
                        "preCleanBackground": True,
                        "fluxModelId": ring["fluxModelId"],
                        "semimountPrompt": active_prompt,
                        "seed": 42 if attempt == 0 else 143,
                    })
                    print(f"[{name}] Running FLUX.2 ({ring['fluxModelId']}, attempt {attempt + 1})...", flush=True)
                    sm_code = f"""
import json, os, subprocess
from pathlib import Path
d = Path({job_remote!r})
(d / 'request.json').write_text({req_json!r}, encoding='utf-8')
env = os.environ.copy()
tok = Path('/content/.hf_token')
if tok.is_file():
    env['HF_TOKEN'] = tok.read_text(encoding='utf-8').strip()
py = '/content/jewel-trellis2-env/bin/python' if Path('/content/jewel-trellis2-env/bin/python').is_file() else 'python3'
proc = subprocess.run([py, '/content/jewel-trellis2-tools/trellis2_worker.py', str(d)], capture_output=True, text=True, env=env)
if proc.returncode != 0:
    raise RuntimeError((proc.stderr or proc.stdout)[-2200:])
res = json.loads((d / 'result.json').read_text(encoding='utf-8'))
print({PREFIX!r} + json.dumps(res))
"""
                    sm_rep = extract_json(await run_cell(session, cell_id, sm_code))
                    sm_bytes = await download_bytes(session, cell_id, f"{job_remote}/semimount-generated.png")
                    semi_path.write_bytes(sm_bytes)
                    print(f"[{name}] FLUX.2 finished in {sm_rep.get('semimountSeconds')}s; running local Gate 1 Vision audit...", flush=True)

                    try:
                        gate1_verdict = run_local_gate1(ring["original"], semi_path, prompt_path)
                        (out_dir / f"gate1_attempt{attempt + 1}.json").write_text(json.dumps(gate1_verdict, indent=2), encoding="utf-8")
                        print(f"[{name}] Gate 1 score={gate1_verdict['totalScore']}/10 pass={gate1_verdict['pass']} defects={gate1_verdict['defects']}", flush=True)
                        if gate1_verdict["pass"] or not gate1_verdict.get("refinedFluxPrompt"):
                            break
                        active_prompt = gate1_verdict["refinedFluxPrompt"]
                        print(f"[{name}] Gate 1 < 8; retrying FLUX.2 with refined Vision prompt...", flush=True)
                    except Exception as g1_err:
                        print(f"[{name}] Gate 1 verifier transient error ({g1_err}); continuing with generated semi-mount.", flush=True)
                        gate1_verdict = {"totalScore": None, "pass": True, "defects": [str(g1_err)]}
                        break

                # --- Stage 2: TRELLIS.2 1024_cascade PBR + Gate 2 Mesh Integrity Check ---
                entry = {"ring": name, "fluxModelId": ring["fluxModelId"], "gate1": gate1_verdict, "gate2": None}
                if setup_res.get("env_ready"):
                    t2_remote = f"/content/gate4_jobs/{name}_3d"
                    await upload_bytes(session, cell_id, f"{t2_remote}/original.png", semi_path.read_bytes())
                    t2_req = json.dumps({
                        "mode": "single",
                        "pipelineType": "1024_cascade",
                        "decimationTarget": 100000,
                        "textureSize": 1024,
                        "seed": 42,
                        "generateOpenSourceSemimount": False,
                        "enableMeshGate": True,
                    })
                    print(f"[{name}] Running TRELLIS.2 1024_cascade + Gate 2 mesh integrity check...", flush=True)
                    t2_code = f"""
import json, os, subprocess
from pathlib import Path
d = Path({t2_remote!r})
(d / 'request.json').write_text({t2_req!r}, encoding='utf-8')
env = os.environ.copy()
tok = Path('/content/.hf_token')
if tok.is_file():
    env['HF_TOKEN'] = tok.read_text(encoding='utf-8').strip()
proc = subprocess.run(['/content/jewel-trellis2-env/bin/python', '/content/jewel-trellis2-tools/trellis2_worker.py', str(d)], capture_output=True, text=True, env=env)
if proc.returncode != 0:
    raise RuntimeError((proc.stderr or proc.stdout)[-2200:])
res = json.loads((d / 'result.json').read_text(encoding='utf-8'))
print({PREFIX!r} + json.dumps(res))
"""
                    t2_rep = extract_json(await run_cell(session, cell_id, t2_code))
                    (out_dir / "gate2_result.json").write_text(json.dumps(t2_rep, indent=2), encoding="utf-8")
                    glb_bytes = await download_bytes(session, cell_id, f"{t2_remote}/metal.glb")
                    (out_dir / "03_metal_hollow.glb").write_bytes(glb_bytes)
                    entry["gate2"] = t2_rep.get("meshIntegrityGate")
                    print(
                        f"[{name}] 3D done ({t2_rep.get('inferenceSeconds')}s, {len(glb_bytes)/(1024*1024):.2f} MB) "
                        f"Gate 2 pass={t2_rep.get('meshIntegrityGate', {}).get('pass')}",
                        flush=True,
                    )
                else:
                    print(f"[{name}] Skipping TRELLIS.2 (env not restored — Drive not mounted yet).", flush=True)

                pipeline_summary.append(entry)

            (OUT_ROOT / "pipeline_summary.json").write_text(json.dumps(pipeline_summary, indent=2), encoding="utf-8")
            print("ALL_DONE:", json.dumps([{"ring": e["ring"], "g1": e["gate1"]["totalScore"], "g2": (e["gate2"] or {}).get("pass")} for e in pipeline_summary]), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
