"""Check the official Colab MCP without opening a browser or running remote code."""
import asyncio
import json
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def probe():
    server = StdioServerParameters(
        command=sys.executable,
        args=['-c', 'from colab_mcp import main; main()'],
    )
    async with stdio_client(server) as (reader, writer):
        async with ClientSession(reader, writer) as session:
            initialized = await session.initialize()
            tools = await session.list_tools()
            names = [tool.name for tool in tools.tools]
            assert 'open_colab_browser_connection' in names
            print(json.dumps({
                'mcp_initialize': 'passed',
                'server': initialized.serverInfo.name,
                'tools': names,
                'browser_connected': False,
                'remote_code_executed': False,
            }, indent=2))


if __name__ == '__main__':
    asyncio.run(asyncio.wait_for(probe(), timeout=60))
