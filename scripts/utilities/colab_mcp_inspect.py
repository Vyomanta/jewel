"""Connect to a Colab notebook via official colab-mcp and dump cells + outputs for debugging."""

from __future__ import annotations

import asyncio
import json
import sys
import time
import webbrowser
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from colab_mcp.websocket_server import ColabWebSocketServer
from mcp import ClientSession

ROOT = Path(__file__).resolve().parents[2]


async def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("Usage: colab_mcp_inspect.py <colab_drive_url>")

    parsed = urlsplit(sys.argv[1])
    clean_url = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, parsed.query, ""))
    if parsed.scheme != "https" or parsed.hostname != "colab.research.google.com" or not parsed.path.startswith("/drive/"):
        raise ValueError("Use a colab.research.google.com/drive/... URL")

    relay_dir = ROOT / "artifacts/colab-relay"
    relay_dir.mkdir(parents=True, exist_ok=True)
    (relay_dir / "launch-config.json").write_text(
        json.dumps({"notebookUrl": clean_url, "python": sys.executable}, indent=2),
        encoding="utf-8",
    )

    async with ColabWebSocketServer() as server:
        connect_url = urlunsplit(
            (parsed.scheme, parsed.netloc, parsed.path, parsed.query, f"mcpProxyToken={server.token}&mcpProxyPort={server.port}")
        )
        (relay_dir / "connection.json").write_text(
            json.dumps({"url": connect_url, "createdAt": time.time()}, indent=2),
            encoding="utf-8",
        )
        print(f"OPEN_CONNECT_URL: {connect_url}", flush=True)
        webbrowser.open_new(connect_url)

        async with ClientSession(
            server.read_stream, server.write_stream, read_timeout_seconds=timedelta(seconds=180)
        ) as session:
            await session.initialize()
            res = await session.call_tool("get_cells", {"includeOutputs": True})
            data = res.structuredContent if res.structuredContent is not None else json.loads(res.content[0].text)
            out_path = relay_dir / "inspect-cells.json"
            out_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
            print(f"SAVED_CELLS: {out_path} ({len(data.get('cells', []))} cells)", flush=True)
            for idx, cell in enumerate(data.get("cells", [])):
                outputs = cell.get("outputs") or []
                print(f"--- CELL {idx} ({cell.get('cell_type', '?')}, id={cell.get('id')}) outputs={len(outputs)} ---", flush=True)
                for o in outputs[-3:]:
                    text = json.dumps(o)[:1200]
                    print("  OUTPUT:", text, flush=True)


if __name__ == "__main__":
    asyncio.run(main())
