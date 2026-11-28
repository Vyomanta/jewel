"""Exercise actual MCP notebook binary transfer using synthetic bytes, no GPU."""
import asyncio
import base64
from datetime import timedelta
import hashlib
import json
from pathlib import Path
import webbrowser

from colab_mcp.websocket_server import ColabWebSocketServer
from mcp import ClientSession
from colab_relay import Notebook, ROOT


async def main():
    async with ColabWebSocketServer() as server:
        webbrowser.open_new(f'https://colab.research.google.com/notebooks/empty.ipynb#mcpProxyToken={server.token}&mcpProxyPort={server.port}')
        async with ClientSession(server.read_stream, server.write_stream, read_timeout_seconds=timedelta(seconds=180)) as session:
            await session.initialize()
            before = await session.call_tool('get_cells', {'includeOutputs': False})
            cells = (before.structuredContent or json.loads(before.content[0].text))['cells']
            ids = {cell['id'] for cell in cells}
            await session.call_tool('add_code_cell', {'cellIndex': len(cells), 'language': 'python', 'code': '# Synthetic byte transfer probe; no GPU inference'})
            after = await session.call_tool('get_cells', {'includeOutputs': False})
            updated = (after.structuredContent or json.loads(after.content[0].text))['cells']
            cell_id = next(cell['id'] for cell in updated if cell['id'] not in ids)
            notebook = Notebook(session, cell_id)
            data = bytes(range(256)) * 800
            encoded = base64.b64encode(data).decode()
            # The same bounded expressions and parser used for real jobs.
            result = await notebook.execute(f"{{'sha256':__import__('hashlib').sha256(__import__('base64').b64decode({encoded!r})).hexdigest(),'data':{encoded!r}}}")
            assert result['sha256'] == hashlib.sha256(data).hexdigest()
            assert base64.b64decode(result['data']) == data
            report = {'actualNotebookMCPTransfer': 'passed', 'syntheticBytes': len(data), 'checksum': result['sha256'],
                      'GPUInference': 'not_run', 'ProAccountSetup': 'not_verified'}
            target = ROOT / 'artifacts/colab-relay/transport-probe.json'
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(report, indent=2))
            # Leave a readable result instead of the encoded probe in the notebook.
            await session.call_tool('update_cell', {'cellId': cell_id, 'content': '# Synthetic 204800-byte round trip passed. No image, credential or GPU inference was used.\nprint("Notebook binary transfer probe passed")'})
            print(json.dumps(report), flush=True)


if __name__ == '__main__':
    asyncio.run(main())
