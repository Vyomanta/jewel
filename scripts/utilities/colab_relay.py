"""Local website -> official Colab MCP notebook -> local viewer, without job ZIPs.

Run using the existing Python environment containing googlecolab/colab-mcp:
  python colab_relay.py --notebook-url https://colab.research.google.com/drive/...
The user mounts Drive and runs the self-contained notebook first. This relay
executes visible notebook cells only for requested jobs. No public tunnel.
"""
import argparse
import asyncio
import base64
from datetime import timedelta
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import urllib.request
import urllib.error
from urllib.parse import urlsplit, urlunsplit
import webbrowser

from colab_mcp.websocket_server import ColabWebSocketServer
from mcp import ClientSession
from relay_queue import dispatch, relay_scope, waiting_message, SingleRelay, RelayAlreadyRunning

ROOT = Path(__file__).resolve().parents[2]
STATE = ROOT / 'artifacts/web-lab/relay-status.json'
TOKEN = ROOT / 'artifacts/web-lab/bridge-token'
PREFIX = 'JEWEL_RELAY_RESULT:'
SCOPE = {}


def status(phase, message):
    STATE.parent.mkdir(parents=True, exist_ok=True)
    value = {'phase': phase, 'message': message, 'updatedAt': time.time(),
             'mode': 'scoped' if SCOPE else 'automatic', 'scope': SCOPE, 'pid': os.getpid()}
    temporary = STATE.with_suffix('.tmp')
    temporary.write_text(json.dumps(value), encoding='utf-8')
    temporary.replace(STATE)
    print(json.dumps(value), flush=True)


async def heartbeat():
    while True:
        await asyncio.sleep(10)
        try:
            if STATE.exists():
                value = json.loads(STATE.read_text())
                value['updatedAt'] = time.time()
                temporary = STATE.with_suffix('.heartbeat.tmp')
                temporary.write_text(json.dumps(value), encoding='utf-8')
                temporary.replace(STATE)
        except (OSError, json.JSONDecodeError):
            # Windows can briefly deny replace while the web server reads status.
            # Retry on the next tick instead of silently losing the heartbeat task.
            continue


def app_request(base, payload):
    request = urllib.request.Request(base + '/api/colab', data=json.dumps(payload).encode(),
        headers={'Content-Type': 'application/json', 'X-Jewel-Token': TOKEN.read_text().strip()})
    try:
        with urllib.request.urlopen(request, timeout=45) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError(error.read().decode()[:1200]) from error


def all_text(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, list):
        for child in value:
            yield from all_text(child)
    elif isinstance(value, dict):
        for child in value.values():
            yield from all_text(child)


def decode_result(result):
    if result.isError:
        raise RuntimeError(str(result.content)[:1500])
    value = result.model_dump(mode='json', exclude_none=True)
    for text in all_text(value):
        for line in text.splitlines():
            if line.startswith(PREFIX):
                return json.loads(line[len(PREFIX):])
    raise RuntimeError('Notebook did not return a relay result: ' + json.dumps(value)[-1800:])


class Notebook:
    def __init__(self, session, cell_id):
        self.session = session
        self.cell_id = cell_id

    async def execute(self, expression):
        code = 'import json\nprint(' + repr(PREFIX) + ' + json.dumps(' + expression + '))'
        updated = await self.session.call_tool('update_cell', {'cellId': self.cell_id, 'content': code})
        if updated.isError:
            raise RuntimeError('Could not update relay cell')
        return decode_result(await self.session.call_tool('run_code_cell', {'cellId': self.cell_id}))

    async def read(self, job_id, name, expected_size=None):
        data = bytearray()
        while expected_size is None or len(data) < expected_size:
            result = await self.execute(f'jewel_read({job_id!r}, {name!r}, {len(data)}, 180000)')
            chunk = base64.b64decode(result['data'], validate=True)
            assert result['offset'] == len(data)
            if not chunk:
                break
            data.extend(chunk)
            if len(data) > 30 * 1024 * 1024:
                raise RuntimeError('Returned file exceeds transfer limit')
        if expected_size is not None and len(data) != expected_size:
            raise RuntimeError('Incomplete output transfer')
        return bytes(data)


async def run_job(notebook, base, job):
    identity = {'jobId': job['id'], 'leaseId': job['leaseId']}
    request = json.dumps(job).encode()
    status('processing', 'Sending reviewed images to Colab')
    try:
        # Self-heal if Colab restarted the VM (e.g., after switching T4 -> L4)
        rt_state = await notebook.execute(
            "{'rt': callable(globals().get('jewel_receive')), 'env': __import__('pathlib').Path('/content/jewel-trellis2-env/bin/python').is_file(), 'drv': __import__('pathlib').Path('/content/drive/MyDrive').is_dir()}"
        )
        if not rt_state.get('drv'):
            app_request(base, {'action': 'progress', **identity, 'stage': 'Mounting Google Drive on fresh L4 runtime...'})
            await notebook.execute("(__import__('google.colab.drive', fromlist=['mount']).mount('/content/drive'), {'mounted': True})[-1]")
        if not rt_state.get('env'):
            app_request(base, {'action': 'progress', **identity, 'stage': 'Restoring cached L4 TRELLIS.2 env from Drive...'})
            await notebook.execute("(__import__('subprocess').Popen(['tar','-xzf','/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz','-C','/content']), {'started': True})[-1]")
            for _ in range(120):
                if (await notebook.execute("{'ready': __import__('pathlib').Path('/content/jewel-trellis2-env/bin/python').is_file() and __import__('pathlib').Path('/content/TRELLIS.2/trellis2').is_dir()}")).get('ready'):
                    break
                await asyncio.sleep(3)
        if not rt_state.get('rt'):
            app_request(base, {'action': 'progress', **identity, 'stage': 'Bootstrapping Jewel runtime on fresh L4...'})
            from build_trellis2_notebook import NOTEBOOK_RUNTIME_CELL
            rt_b64 = base64.b64encode(NOTEBOOK_RUNTIME_CELL.encode('utf-8')).decode('ascii')
            await notebook.execute(f"(exec(__import__('base64').b64decode({rt_b64!r}).decode('utf-8'), globals()), {{'bootstrapped': True}})[-1]")

        # Keep Colab worker files in sync with local code before each job.
        t2_cond, t2_work = ROOT / 'scripts/colab/trellis2_conditioning.py', ROOT / 'scripts/colab/trellis2_worker.py'
        if t2_cond.is_file() and t2_work.is_file():
            cond_b64 = base64.b64encode(t2_cond.read_bytes()).decode()
            work_b64 = base64.b64encode(t2_work.read_bytes()).decode()
            await notebook.execute(
                f"(__import__('pathlib').Path('/content/jewel-trellis2-tools').mkdir(parents=True,exist_ok=True), __import__('pathlib').Path('/content/jewel-trellis2-tools/trellis2_conditioning.py').write_bytes(__import__('base64').b64decode({cond_b64!r})), __import__('pathlib').Path('/content/jewel-trellis2-tools/trellis2_worker.py').write_bytes(__import__('base64').b64decode({work_b64!r})), {{'ok': True}})[-1]"
            )
        for offset in range(0, len(request), 180000):
            chunk = base64.b64encode(request[offset:offset + 180000]).decode()
            received = await notebook.execute(f'jewel_receive({job["id"]!r}, {offset}, {chunk!r})')
            assert received['offset'] == min(offset + 180000, len(request))
        await notebook.execute(f'jewel_start({job["id"]!r}, {hashlib.sha256(request).hexdigest()!r})')
        deadline = time.monotonic() + 900
        while time.monotonic() < deadline:
            result = await notebook.execute(f'jewel_status({job["id"]!r})')
            if result['status'] == 'failed':
                raise RuntimeError(result['error'])
            if result['status'] == 'completed':
                break
            app_request(base, {'action': 'progress', **identity, 'stage': result.get('stage', 'Running in Colab')})
            await asyncio.sleep(3)
        else:
            raise TimeoutError('GPU test deadline exceeded')
        app_request(base, {'action': 'progress', **identity, 'stage': 'Returning fresh model from Colab'})
        model = await notebook.read(job['id'], 'metal.glb', result['bytes'])
        if hashlib.sha256(model).hexdigest() != result['sha256']:
            raise RuntimeError('Returned model checksum mismatch')
        for offset in range(0, len(model), 240000):
            app_request(base, {'action': 'chunk', **identity, 'offset': offset,
                              'data': base64.b64encode(model[offset:offset + 240000]).decode()})
        processed = await notebook.read(job['id'], 'processed-0.png')
        app_request(base, {'action': 'complete', **identity, 'sha256': result['sha256'], 'report': result['report'],
                          'processed': base64.b64encode(processed).decode()})
        evidence = ROOT / 'artifacts/colab-relay' / job['id']
        evidence.mkdir(parents=True, exist_ok=True)
        (evidence / 'result.json').write_text(json.dumps(result, indent=2))
        (evidence / 'metal.glb').write_bytes(model)
        status('ready', 'Fresh model received; ready for another reviewed test')
    except BaseException as error:
        try:
            await notebook.execute(f'jewel_cancel({job["id"]!r})')
        except Exception:
            pass
        try:
            app_request(base, {'action': 'failed', **identity, 'error': str(error)[:2500]})
        except Exception:
            pass
        status('error', 'Colab test failed: ' + str(error)[:500])
        raise


async def main(args):
    global SCOPE
    SCOPE = relay_scope(args)
    is_new = getattr(args, 'new_notebook', False) or args.notebook_url.strip() == 'new'
    if is_new:
        base_url = 'https://colab.research.google.com/'
    else:
        parsed = urlsplit(args.notebook_url)
        if parsed.scheme != 'https' or parsed.hostname != 'colab.research.google.com' or not parsed.path.startswith('/drive/'):
            raise ValueError('Use the saved notebook URL from colab.research.google.com/drive/... or pass --new')
        base_url = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, parsed.query, ''))
    async with ColabWebSocketServer() as server:
        frag = f'create=true&mcpProxyToken={server.token}&mcpProxyPort={server.port}' if is_new else f'mcpProxyToken={server.token}&mcpProxyPort={server.port}'
        url = f'{base_url}#{frag}'
        connection_file = ROOT / 'artifacts/colab-relay/connection.json'
        connection_file.parent.mkdir(parents=True, exist_ok=True)
        connection_file.write_text(json.dumps({'url': url, 'createdAt': time.time()}), encoding='utf-8')
        (connection_file.parent / 'launch-config.json').write_text(json.dumps({
            'notebookUrl': base_url,
            'python': sys.executable}), encoding='utf-8')
        status('connecting', 'Connecting the new Colab notebook; accept the normal connection prompt')
        webbrowser.open_new(url)
        heartbeat_task = asyncio.create_task(heartbeat())
        async with ClientSession(server.read_stream, server.write_stream,
                                 read_timeout_seconds=timedelta(seconds=600)) as session:
            await session.initialize()
            tools = await session.list_tools()
            required = {'get_cells', 'add_code_cell', 'update_cell', 'run_code_cell'}
            if not required <= {tool.name for tool in tools.tools}:
                raise RuntimeError('Connected Colab notebook lacks required tools')
            cells_result = await session.call_tool('get_cells', {'includeOutputs': False})
            value = cells_result.structuredContent
            if value is None:
                value = json.loads(cells_result.content[0].text)
            cells = value['cells']
            # Reuse last cell if it is already a relay control cell; otherwise append one visible control cell.
            if cells and '# Jewelry website relay control cell' in ''.join(cells[-1].get('source', [])):
                control_cell_id = cells[-1]['id']
            else:
                existing_ids = {cell['id'] for cell in cells}
                await session.call_tool('add_code_cell', {'cellIndex': len(cells), 'language': 'python', 'code': '# Jewelry website relay control cell'})
                result = await session.call_tool('get_cells', {'includeOutputs': False})
                updated = result.structuredContent or json.loads(result.content[0].text)
                new_cells = [cell for cell in updated['cells'] if cell['id'] not in existing_ids]
                if len(new_cells) != 1:
                    raise RuntimeError('Could not identify the new relay cell')
                control_cell_id = new_cells[0]['id']
            notebook = Notebook(session, control_cell_id)
            # Auto-bootstrap TRELLIS.2 cached Drive env + worker tools if this is the TRELLIS.2 Pro notebook.
            t2_cond = ROOT / 'scripts/colab/trellis2_conditioning.py'
            t2_work = ROOT / 'scripts/colab/trellis2_worker.py'
            if t2_cond.is_file() and t2_work.is_file():
                mounted = await notebook.execute("{'mounted': __import__('pathlib').Path('/content/drive/MyDrive').is_dir()}")
                if not mounted.get('mounted'):
                    status('connecting', 'Mounting Google Drive in Colab; approve the Drive prompt if shown')
                    await notebook.execute("(__import__('google.colab.drive', fromlist=['mount']).mount('/content/drive'), {'mounted': True})[-1]")
                    for _ in range(45):
                        if (await notebook.execute("{'mounted': __import__('pathlib').Path('/content/drive/MyDrive').is_dir()}")).get('mounted'):
                            break
                        await asyncio.sleep(3)
                status('connecting', 'Checking cached TRELLIS.2 environment and syncing worker tools')
                env_state = await notebook.execute("{'ready': __import__('pathlib').Path('/content/jewel-trellis2-env/bin/python').is_file(), 'archive': __import__('pathlib').Path('/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz').is_file()}")
                if not env_state.get('ready') and env_state.get('archive'):
                    status('connecting', 'Restoring cached TRELLIS.2 env from Drive (async)...')
                    await notebook.execute("(__import__('subprocess').Popen(['tar','-xzf','/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz','-C','/content']), {'started': True})[-1]")
                    for _ in range(120):
                        if (await notebook.execute("{'ready': __import__('pathlib').Path('/content/jewel-trellis2-env/bin/python').is_file() and __import__('pathlib').Path('/content/TRELLIS.2/trellis2').is_dir()}")).get('ready'):
                            break
                        await asyncio.sleep(4)
                cond_b64 = base64.b64encode(t2_cond.read_bytes()).decode()
                work_b64 = base64.b64encode(t2_work.read_bytes()).decode()
                await notebook.execute(
                    f"(__import__('pathlib').Path('/content/jewel-trellis2-tools').mkdir(parents=True,exist_ok=True), __import__('pathlib').Path('/content/jewel-trellis2-tools/trellis2_conditioning.py').write_bytes(__import__('base64').b64decode({cond_b64!r})), __import__('pathlib').Path('/content/jewel-trellis2-tools/trellis2_worker.py').write_bytes(__import__('base64').b64decode({work_b64!r})), {{'ok': True}})[-1]"
                )
                has_start = await notebook.execute("{'ok': callable(globals().get('jewel_start'))}")
                if not has_start.get('ok'):
                    runtime_cell = next((c['id'] for c in cells if 'def jewel_start' in ''.join(c.get('source', []))), cells[4]['id'] if len(cells) > 4 else None)
                    if runtime_cell:
                        await session.call_tool('run_code_cell', {'cellId': runtime_cell})
                hf_token = os.environ.get('HF_TOKEN', '').strip()
                if hf_token:
                    tok_b64 = base64.b64encode(hf_token.encode()).decode()
                    await notebook.execute(f"(__import__('os').environ.__setitem__('HF_TOKEN', __import__('base64').b64decode({tok_b64!r}).decode()), {{'hf': True}})[-1]")
                    await session.call_tool('update_cell', {'cellId': control_cell_id, 'content': '# Jewelry website relay control cell'})
                # Auto-define jewel_start/jewel_receive/jewel_status runtime functions in a fresh notebook
                has_runtime = await notebook.execute("{'ok': callable(globals().get('jewel_start'))}")
                if not has_runtime.get('ok'):
                    status('connecting', 'Bootstrapping Jewel TRELLIS.2 runtime functions in the new Colab notebook...')
                    from build_trellis2_notebook import NOTEBOOK_RUNTIME_CELL
                    rt_b64 = base64.b64encode(NOTEBOOK_RUNTIME_CELL.encode('utf-8')).decode('ascii')
                    await notebook.execute(f"(exec(__import__('base64').b64decode({rt_b64!r}).decode('utf-8'), globals()), {{'bootstrapped': True}})[-1]")
            ready = await notebook.execute("{'ready': callable(globals().get('jewel_start')), 'cache': __import__('pathlib').Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD/trellis_cache/checkpoint_manifest.json').is_file() or __import__('pathlib').Path('/content/drive/MyDrive/Jewel_Trellis2_Cache/ready.json').is_file() or __import__('pathlib').Path('/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz').is_file()}")
            if not ready['ready'] or not ready['cache']:
                raise RuntimeError('Run all fresh-start setup cells until JEWEL_READY in this notebook first')
            status('ready', waiting_message(args))
            if args.probe_only:
                heartbeat_task.cancel()
                status('offline', 'Notebook connection probe passed; start the relay for automatic jobs')
                return
            try:
                await dispatch(args, notebook, app_request, run_job, status)
            finally:
                heartbeat_task.cancel()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--notebook-url', required=True)
    parser.add_argument('--app-url', default='http://127.0.0.1:3100')
    parser.add_argument('--idle-minutes', type=float, default=30)
    parser.add_argument('--once', action='store_true', help='Diagnostic option: stop after one test; omitted for normal automatic use')
    parser.add_argument('--job-id', help='Diagnostic option: restrict to one test; omitted for normal automatic use')
    parser.add_argument('--session-id', help='Diagnostic option: restrict to one study; omitted for normal automatic use')
    parser.add_argument('--probe-only', action='store_true')
    arguments = parser.parse_args()
    try:
        lock_name = 'jewel-colab-relay-' + hashlib.sha256(str(ROOT).casefold().encode()).hexdigest()[:16] + '.lock'
        with SingleRelay(Path(tempfile.gettempdir()) / lock_name):
            asyncio.run(main(arguments))
    except RelayAlreadyRunning as error:
        print(str(error), flush=True)
    except KeyboardInterrupt:
        status('offline', 'Relay stopped')
    except Exception as error:
        status('error', str(error)[:1000])
        raise
