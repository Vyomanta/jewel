"""Notebook functions used by the local official-MCP relay. No public server."""
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import time
import uuid

JEWEL_ROOT = Path('/content/jewel-lab')
JEWEL_PROJECT = Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD')
JEWEL_PROCESSES = {}


def jewel_directory(job_id):
    return JEWEL_ROOT / str(uuid.UUID(job_id))


def jewel_receive(job_id, offset, data):
    directory = jewel_directory(job_id)
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / 'incoming.json'
    chunk = base64.b64decode(data, validate=True)
    length = target.stat().st_size if target.exists() else 0
    if length != offset or length + len(chunk) > 25 * 1024 * 1024:
        raise ValueError('Unexpected input offset or oversized input')
    with target.open('ab') as stream:
        stream.write(chunk)
    return {'offset': length + len(chunk)}


def jewel_start(job_id, sha256):
    directory = jewel_directory(job_id)
    incoming = (directory / 'incoming.json').read_bytes()
    assert hashlib.sha256(incoming).hexdigest() == sha256, 'Input checksum mismatch'
    job = json.loads(incoming)
    assert job['id'] == job_id
    uuid.UUID(job['sessionId']); uuid.UUID(job['leaseId'])
    assert job['mode'] in ['single', 'stochastic', 'multidiffusion']
    assert 0 <= job['maskInset'] <= .35 and len(job['stones']) <= 100
    assert not (directory / 'request.json').exists(), 'Job already started; queue a fresh test'
    if any(item['process'].poll() is None for item in JEWEL_PROCESSES.values()):
        raise RuntimeError('Another test is running')
    (directory / 'original.png').write_bytes(base64.b64decode(job.pop('original'), validate=True))
    for image in job.pop('views'):
        assert image['name'] in ['front', 'side', 'top', 'rear']
        (directory / (image['name'] + '.png')).write_bytes(base64.b64decode(image['data'], validate=True))
    (directory / 'request.json').write_text(json.dumps(job))
    worker = Path('/content/jewel-notebook-tools/trellis_worker.py')
    assert worker.is_file(), 'Run the final notebook setup cell first'
    env = os.environ.copy()
    env.update(ATTN_BACKEND='xformers', SPARSE_ATTN_BACKEND='xformers', SPCONV_ALGO='native',
               PYTHONDONTWRITEBYTECODE='1', PYTHONPATH='/content/jewel-trellis-src',
               TORCH_HOME=str(JEWEL_PROJECT / 'trellis_cache/torch'),
               U2NET_HOME=str(JEWEL_PROJECT / 'trellis_cache/rembg'), CUDA_HOME='/content/jewel-cuda118',
               MAX_JOBS='2', TORCH_CUDA_ARCH_LIST='7.5')
    env['PATH'] = '/content/jewel-trellis-env/bin:/content/jewel-cuda118/bin:' + env['PATH']
    env['LD_LIBRARY_PATH'] = '/content/jewel-cuda118/lib:/content/jewel-cuda118/lib64:' + env.get('LD_LIBRARY_PATH', '')
    env['CC'] = '/content/jewel-cuda118/bin/x86_64-conda-linux-gnu-gcc'
    env['CXX'] = env['CUDAHOSTCXX'] = '/content/jewel-cuda118/bin/x86_64-conda-linux-gnu-g++'
    with (directory / 'inference.log').open('w') as log:
        process = subprocess.Popen(['/content/jewel-trellis-env/bin/python', '-u', str(worker), str(directory)],
                                   env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    JEWEL_PROCESSES[job_id] = {'process': process, 'started': time.monotonic()}
    return {'status': 'processing', 'jobId': job_id}


def jewel_cancel(job_id):
    item = JEWEL_PROCESSES.get(job_id)
    if item and item['process'].poll() is None:
        os.killpg(item['process'].pid, signal.SIGTERM)
        try:
            item['process'].wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(item['process'].pid, signal.SIGKILL)
            item['process'].wait()
    return {'status': 'cancelled'}


def jewel_status(job_id):
    directory = jewel_directory(job_id)
    item = JEWEL_PROCESSES[job_id]
    if item['process'].poll() is None and time.monotonic() - item['started'] > 540:
        jewel_cancel(job_id)
        return {'status': 'failed', 'error': 'Nine-minute GPU test deadline exceeded'}
    report_path = directory / 'result.json'
    try:
        report = json.loads(report_path.read_text()) if report_path.exists() else {}
    except json.JSONDecodeError:
        report = {}
    if item['process'].poll() is None:
        return {'status': 'processing', 'stage': report.get('stage', 'Starting TRELLIS')}
    if item['process'].returncode or report.get('status') != 'completed':
        return {'status': 'failed', 'error': report.get('error') or (directory / 'inference.log').read_text(errors='replace')[-2000:]}
    model = (directory / 'metal.glb').read_bytes()
    if not item.get('archived'):
        archive = JEWEL_PROJECT / 'lab-tests' / job_id
        try:
            shutil.copytree(directory, archive, dirs_exist_ok=True)
            item['archived'] = str(archive)
        except Exception as error:
            item['archived'] = 'Drive archive failed: ' + str(error)
    return {'status': 'completed', 'report': report, 'bytes': len(model),
            'sha256': hashlib.sha256(model).hexdigest(), 'archive': item['archived']}


def jewel_read(job_id, name, offset=0, size=180000):
    assert name in ['metal.glb', 'processed-0.png', 'inference.log']
    assert 0 <= offset and 0 < size <= 240000
    with (jewel_directory(job_id) / name).open('rb') as stream:
        stream.seek(offset)
        return {'offset': offset, 'data': base64.b64encode(stream.read(size)).decode()}


print('JEWEL_READY: notebook transfer functions loaded; no inference has run.')
