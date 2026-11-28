"""Run Gate 2 (SAM 2 + TRELLIS.2) on analyzed Step 1 ring folders via official colab-mcp."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import sys
import time
import uuid
import webbrowser
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from colab_mcp.websocket_server import ColabWebSocketServer
from mcp import ClientSession

ROOT = Path(__file__).resolve().parents[2]
PREFIX = "JEWEL_GATE2_RESULT:"


def parse_tool_result(res) -> dict:
    if getattr(res, "structuredContent", None) is not None:
        return res.structuredContent
    return json.loads(res.content[0].text)


async def exec_json(session: ClientSession, cell_id: str, expr: str) -> dict:
    code = f"import json\nprint({PREFIX!r} + json.dumps({expr}))"
    await session.call_tool("update_cell", {"cellId": cell_id, "content": code})
    res = parse_tool_result(await session.call_tool("run_code_cell", {"cellId": cell_id}))
    outputs = res.get("outputs") or []
    for o in outputs:
        if o.get("output_type") == "error":
            raise RuntimeError(f"Colab cell error: {o.get('ename')}: {o.get('evalue')}")
        text = "".join(o.get("text", [])) if "text" in o else ""
        for line in text.splitlines():
            if line.startswith(PREFIX):
                return json.loads(line[len(PREFIX):])
    raise RuntimeError(f"No structured result from Colab cell: {json.dumps(outputs)[:800]}")


async def read_remote_file(session: ClientSession, cell_id: str, job_id: str, name: str, expected_size: int | None = None) -> bytes:
    data = bytearray()
    while True:
        chunk_info = await exec_json(session, cell_id, f"jewel_read({job_id!r}, {name!r}, {len(data)}, 180000)")
        raw = base64.b64decode(chunk_info["data"])
        if not raw:
            break
        data.extend(raw)
        if len(data) > 60 * 1024 * 1024:
            raise RuntimeError(f"Remote file {name} exceeded 60MB limit")
    if expected_size is not None and len(data) != expected_size:
        raise RuntimeError(f"Incomplete read for {name}: got {len(data)}, expected {expected_size}")
    return bytes(data)


async def run_one_ring(session: ClientSession, cell_id: str, sample_dir: Path, out_root: Path) -> dict:
    analysis = json.loads((sample_dir / "analysis.json").read_text(encoding="utf-8"))
    original_bytes = (sample_dir / "reference.png").read_bytes()
    job_id = str(uuid.uuid4())

    payload = {
        "id": job_id,
        "sessionId": str(uuid.uuid4()),
        "leaseId": str(uuid.uuid4()),
        "mode": "single",
        "maskInset": 0.08,
        "settingType": analysis.get("ring", {}).get("settingType", "unknown"),
        "stones": analysis.get("stones", []),
        "original": base64.b64encode(original_bytes).decode(),
        "views": [],
    }
    raw_req = json.dumps(payload).encode("utf-8")
    req_sha = hashlib.sha256(raw_req).hexdigest()

    print(f"\n=== [{sample_dir.name}] job={job_id} ({len(payload['stones'])} stones, {len(raw_req)//1024} KB) ===", flush=True)
    for offset in range(0, len(raw_req), 180000):
        chunk = base64.b64encode(raw_req[offset : offset + 180000]).decode()
        ack = await exec_json(session, cell_id, f"jewel_receive({job_id!r}, {offset}, {chunk!r})")
        assert ack["offset"] == min(offset + 180000, len(raw_req))

    await exec_json(session, cell_id, f"jewel_start({job_id!r}, {req_sha!r})")
    last_stage = None
    deadline = time.monotonic() + 900
    while time.monotonic() < deadline:
        st = await exec_json(session, cell_id, f"jewel_status({job_id!r})")
        if st["status"] == "failed":
            raise RuntimeError(f"{sample_dir.name} failed: {st.get('error')}")
        if st["status"] == "completed":
            break
        stage = st.get("stage")
        if stage != last_stage:
            print(f"  stage: {stage}", flush=True)
            last_stage = stage
        await asyncio.sleep(4)
    else:
        raise TimeoutError(f"{sample_dir.name} exceeded 9-minute deadline")

    out_dir = out_root / sample_dir.name
    out_dir.mkdir(parents=True, exist_ok=True)
    glb = await read_remote_file(session, cell_id, job_id, "metal.glb", st["bytes"])
    assert hashlib.sha256(glb).hexdigest() == st["sha256"], "GLB checksum mismatch"
    (out_dir / "metal.glb").write_bytes(glb)

    for fname in ("processed-0.png", "stone-mask.png"):
        try:
            blob = await read_remote_file(session, cell_id, job_id, fname)
            (out_dir / fname).write_bytes(blob)
        except Exception as e:
            print(f"  note: could not fetch {fname}: {e}", flush=True)

    (out_dir / "result.json").write_text(json.dumps(st, indent=2), encoding="utf-8")
    rep = st["report"]
    summary = {
        "ring": sample_dir.name,
        "jobId": job_id,
        "gpu": rep.get("gpu"),
        "pipelineType": rep.get("pipelineType"),
        "maskSource": rep.get("maskSource"),
        "conditioningSeconds": rep.get("conditioningSeconds"),
        "loadSeconds": rep.get("loadSeconds"),
        "inferenceSeconds": rep.get("inferenceSeconds"),
        "peakAllocatedGiB": rep.get("peakAllocatedGiB"),
        "vertices": rep.get("vertices"),
        "faces": rep.get("faces"),
        "watertight": rep.get("watertight"),
        "components": rep.get("components"),
        "fragmented": rep.get("fragmented"),
        "glbBytes": len(glb),
        "outDir": str(out_dir),
    }
    print("  DONE:", json.dumps(summary), flush=True)
    return summary


async def main() -> None:
    if len(sys.argv) < 3:
        raise SystemExit("Usage: run_gate2_trellis2.py <colab_drive_url> <sample_dir1> [sample_dir2 ...]")
    url_arg = sys.argv[1]
    sample_dirs = [Path(p) for p in sys.argv[2:]]
    parsed = urlsplit(url_arg)
    sub = os.environ.get("OUT_SUBDIR", "gate2-trellis2-pbr").strip() or "gate2-trellis2-pbr"
    out_root = ROOT / f"artifacts/{sub}/2026-11-22"
    out_root.mkdir(parents=True, exist_ok=True)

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
            print(f"Connected ({len(cells)} cells), using control cell {cell_id}", flush=True)

            # Ensure Cell 1 (Google Drive mount) has completed; trigger it automatically if needed.
            mount_check = await exec_json(session, cell_id, "{'mounted': __import__('pathlib').Path('/content/drive/MyDrive').is_dir()}")
            if not mount_check.get("mounted"):
                print("Triggering Cell 1 (Google Drive mount) — accept the Drive prompt in Colab if shown...", flush=True)
                await session.call_tool("run_code_cell", {"cellId": cells[1]["id"]})

            # Auto-restore cached Drive env + tools + runtime functions if this is a fresh L4 session.
            cond_b64 = base64.b64encode((ROOT / "scripts/colab/trellis2_conditioning.py").read_bytes()).decode()
            worker_b64 = base64.b64encode((ROOT / "scripts/colab/trellis2_worker.py").read_bytes()).decode()
            bootstrap_code = f"""
import base64, json, pathlib, subprocess
assert pathlib.Path('/content/drive/MyDrive').is_dir(), 'Google Drive not mounted.'
if not pathlib.Path('/content/jewel-trellis2-env/bin/python').is_file():
    arch = pathlib.Path('/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz')
    assert arch.is_file(), f'Cached env archive missing: {{arch}}'
    print('Restoring cached TRELLIS.2 env from Drive...', flush=True)
    subprocess.run(['tar', '-xzf', str(arch), '-C', '/content'], check=True)
tools = pathlib.Path('/content/jewel-trellis2-tools')
tools.mkdir(parents=True, exist_ok=True)
(tools / 'trellis2_conditioning.py').write_bytes(base64.b64decode({cond_b64!r}))
(tools / 'trellis2_worker.py').write_bytes(base64.b64decode({worker_b64!r}))
print({PREFIX!r} + json.dumps({{'bootstrapped': True, 'hasJewelStart': callable(globals().get('jewel_start'))}}))
"""
            await session.call_tool("update_cell", {"cellId": cell_id, "content": bootstrap_code})
            boot_res = parse_tool_result(await session.call_tool("run_code_cell", {"cellId": cell_id}))
            boot_info = None
            for o in boot_res.get("outputs") or []:
                if o.get("output_type") == "error":
                    raise RuntimeError(f"Bootstrap error: {o.get('ename')}: {o.get('evalue')}")
                for line in ("".join(o.get("text", [])) if "text" in o else "").splitlines():
                    if line.startswith(PREFIX):
                        boot_info = json.loads(line[len(PREFIX):])
            if not boot_info:
                raise RuntimeError(f"Bootstrap produced no result: {boot_res}")
            print(f"Bootstrap OK: {boot_info}", flush=True)
            if not boot_info.get("hasJewelStart"):
                runtime_cell = next((c["id"] for c in cells if "def jewel_start" in "".join(c.get("source", []))), cells[4]["id"])
                print(f"Loading runtime cell {runtime_cell}...", flush=True)
                await session.call_tool("run_code_cell", {"cellId": runtime_cell})
                print("JEWEL_READY loaded!", flush=True)
            hf_token = os.environ.get("HF_TOKEN", "").strip()
            if hf_token:
                # Set in-memory for this runtime only, then immediately clear the cell content so no secret remains in the notebook.
                tok_b64 = base64.b64encode(hf_token.encode()).decode()
                await exec_json(
                    session,
                    cell_id,
                    f"(__import__('os').environ.__setitem__('HF_TOKEN', __import__('base64').b64decode({tok_b64!r}).decode()), {{'hfAuth': True}})[1]",
                )
                await session.call_tool("update_cell", {"cellId": cell_id, "content": "# Jewel Gate 2 MCP control cell"})
            else:
                # Pull HF_TOKEN from Colab Secrets (userdata) if stored in the user's Colab account.
                secret_code = f"""
import json, os
ok = bool(os.environ.get('HF_TOKEN', '').strip())
if not ok:
    try:
        from google.colab import userdata
        tok = (userdata.get('HF_TOKEN') or '').strip()
        if tok:
            os.environ['HF_TOKEN'] = tok
            os.environ['HUGGING_FACE_HUB_TOKEN'] = tok
            ok = True
    except Exception:
        pass
print({PREFIX!r} + json.dumps({{'hfAuthFromSecrets': ok}}))
"""
                await session.call_tool("update_cell", {"cellId": cell_id, "content": secret_code})
                sres = parse_tool_result(await session.call_tool("run_code_cell", {"cellId": cell_id}))
                print("HF_TOKEN Colab Secrets check:", sres.get("outputs"), flush=True)

            results = []
            for sd in sample_dirs:
                results.append(await run_one_ring(session, cell_id, sd, out_root))

            (out_root / "summary.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
            print("\nALL_GATE2_DONE:", out_root / "summary.json", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
