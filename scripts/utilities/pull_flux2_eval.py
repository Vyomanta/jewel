"""Pull already-generated FLUX.2 eval PNGs from /content/flux_eval/ in safe 200KB chunks."""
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
EVAL_DIR = ROOT / "artifacts/flux2-prompt-eval/2026-11-27"
PREFIX = "JEWEL_PULL:"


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
    raise RuntimeError("No prefixed output: " + json.dumps(res)[-1200:])


async def main() -> None:
    url_arg = sys.argv[1]
    parsed = urlsplit(url_arg)
    files = [
        ("01_classic_round_solitaire_semimount_whitebg.png", "01_classic_round_solitaire_flux2_whitebg.png"),
        ("02_halo_oval_pave_semimount_raw.png", "02_halo_oval_pave_flux2_raw.png"),
        ("02_halo_oval_pave_semimount_whitebg.png", "02_halo_oval_pave_flux2_whitebg.png"),
        ("ring_gemstone_yellow_sapphire_18k_semimount_raw.png", "ring_gemstone_yellow_sapphire_18k_flux2_raw.png"),
        ("ring_gemstone_yellow_sapphire_18k_semimount_whitebg.png", "ring_gemstone_yellow_sapphire_18k_flux2_whitebg.png"),
    ]
    async with ColabWebSocketServer() as server:
        connect_url = urlunsplit(
            (parsed.scheme, parsed.netloc, parsed.path, parsed.query, f"mcpProxyToken={server.token}&mcpProxyPort={server.port}")
        )
        print(f"OPEN_CONNECT_URL: {connect_url}", flush=True)
        webbrowser.open_new(connect_url)
        async with ClientSession(
            server.read_stream, server.write_stream, read_timeout_seconds=timedelta(seconds=120)
        ) as session:
            await session.initialize()
            cells = parse_tool_result(await session.call_tool("get_cells", {"includeOutputs": False}))["cells"]
            cell_id = cells[-1]["id"]
            for remote_name, local_name in files:
                buf = bytearray()
                offset = 0
                while True:
                    code = f"""
import base64, json
from pathlib import Path
data = Path('/content/flux_eval/{remote_name}').read_bytes()
chunk = data[{offset}:{offset + 200000}]
print({PREFIX!r} + json.dumps({{'total': len(data), 'offset': {offset}, 'b64': base64.b64encode(chunk).decode('ascii')}}))
"""
                    await session.call_tool("update_cell", {"cellId": cell_id, "content": code})
                    res = extract_json(parse_tool_result(await session.call_tool("run_code_cell", {"cellId": cell_id})))
                    chunk = base64.b64decode(res["b64"])
                    buf.extend(chunk)
                    offset += len(chunk)
                    if offset >= res["total"] or not chunk:
                        break
                out_path = EVAL_DIR / local_name
                out_path.write_bytes(bytes(buf))
                print(f"Saved {out_path} ({len(buf)} bytes)", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
