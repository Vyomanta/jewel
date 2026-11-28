"""Patch Cells 2, 3, 4 of the Colab TRELLIS.2 notebook via official colab-mcp and run them."""

from __future__ import annotations

import asyncio
import json
import sys
import webbrowser
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from colab_mcp.websocket_server import ColabWebSocketServer
from mcp import ClientSession

ROOT = Path(__file__).resolve().parents[2]
NB_PATH = ROOT / "experiments/trellis/Jewelry_Lab_Trellis2_Pro.ipynb"


def parse_tool_result(res) -> dict:
    if getattr(res, "structuredContent", None) is not None:
        return res.structuredContent
    return json.loads(res.content[0].text)


async def main() -> None:
    url_arg = sys.argv[1]
    parsed = urlsplit(url_arg)
    local_nb = json.loads(NB_PATH.read_text(encoding="utf-8"))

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
            print(f"Connected! Found {len(cells)} cells.", flush=True)

            for idx in (2, 3, 4):
                cell_id = cells[idx]["id"]
                new_code = "".join(local_nb["cells"][idx]["source"])
                print(f"Updating cell {idx} ({cell_id})...", flush=True)
                await session.call_tool("update_cell", {"cellId": cell_id, "content": new_code})

            for idx in (2, 3, 4):
                cell_id = cells[idx]["id"]
                print(f"Running cell {idx} ({cell_id})...", flush=True)
                run_res = await session.call_tool("run_code_cell", {"cellId": cell_id})
                payload = parse_tool_result(run_res)
                out_file = ROOT / f"artifacts/colab-relay/cell-{idx}-output.json"
                out_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")
                outputs = payload.get("outputs") or []
                has_err = any(o.get("output_type") == "error" for o in outputs)
                print(f"Cell {idx} finished: outputs={len(outputs)} error={has_err}", flush=True)
                for o in outputs[-3:]:
                    txt = "".join(o.get("text", [])) if "text" in o else json.dumps(o)
                    print(f"  [{o.get('name', o.get('output_type'))}] {txt[-1200:]}", flush=True)
                if has_err:
                    sys.exit(1)

            print("ALL_CELLS_READY", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
