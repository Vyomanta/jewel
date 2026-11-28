"""Persistent local client for the official Colab MCP browser bridge."""
import asyncio
from datetime import timedelta
import json
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


def emit(value):
    print(json.dumps(value, ensure_ascii=True), flush=True)


async def main():
    server = StdioServerParameters(
        command=sys.executable,
        args=['-c', 'from colab_mcp import main; main()'],
    )
    async with stdio_client(server) as (reader, writer):
        async with ClientSession(reader, writer, read_timeout_seconds=timedelta(seconds=180)) as session:
            info = await session.initialize()
            emit({'event': 'initialized', 'server': info.serverInfo.name})
            result = await session.call_tool('open_colab_browser_connection', {})
            emit({'event': 'browser_connection', 'result': result.model_dump(mode='json', exclude_none=True)})
            emit({'event': 'ready_for_commands'})
            while True:
                line = await asyncio.to_thread(sys.stdin.readline)
                if not line:
                    break
                try:
                    command = json.loads(line)
                    action = command.get('action')
                    if action == 'close':
                        break
                    if action == 'list_tools':
                        result = await session.list_tools()
                    elif action == 'connect':
                        result = await session.call_tool('open_colab_browser_connection', {})
                    elif action == 'call':
                        result = await session.call_tool(command['name'], command.get('arguments', {}))
                    else:
                        raise ValueError('Unknown command action')
                    emit({'event': 'result', 'action': action, 'result': result.model_dump(mode='json', exclude_none=True)})
                except Exception as error:
                    emit({'event': 'error', 'type': type(error).__name__, 'message': str(error)})
    emit({'event': 'closed'})


if __name__ == '__main__':
    asyncio.run(main())
