"""Run a one-shot diagnostic Python snippet in the connected Colab notebook via official colab-mcp."""

from __future__ import annotations

import asyncio
import json
import sys
import webbrowser
from datetime import timedelta
from urllib.parse import urlsplit, urlunsplit

from colab_mcp.websocket_server import ColabWebSocketServer
from mcp import ClientSession


def parse_tool_result(res) -> dict:
    if getattr(res, "structuredContent", None) is not None:
        return res.structuredContent
    return json.loads(res.content[0].text)


async def main() -> None:
    url_arg, code = sys.argv[1], sys.argv[2]
    parsed = urlsplit(url_arg)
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
            await session.call_tool("update_cell", {"cellId": cell_id, "content": code})
            res = parse_tool_result(await session.call_tool("run_code_cell", {"cellId": cell_id}))
            for o in res.get("outputs") or []:
                txt = "".join(o.get("text", [])) if "text" in o else json.dumps(o)
                print(txt, flush=True)


if __name__ == "__main__":
    asyncio.run(main())
