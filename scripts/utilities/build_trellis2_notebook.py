"""Generate the self-contained Colab Pro (L4/A100) SAM 2 + TRELLIS.2 notebook for MCP relay."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONDITIONING_SRC = (ROOT / "scripts/colab/trellis2_conditioning.py").read_text(encoding="utf-8")
WORKER_SRC = (ROOT / "scripts/colab/trellis2_worker.py").read_text(encoding="utf-8")


def cell(kind: str, source: str) -> dict:
    lines = source.splitlines(keepends=True)
    if kind == "markdown":
        return {"cell_type": "markdown", "metadata": {}, "source": lines}
    return {"cell_type": "code", "execution_count": None, "metadata": {}, "outputs": [], "source": lines}


NOTEBOOK_RUNTIME_CELL = r'''"""Notebook MCP transfer functions for SAM 2 + TRELLIS.2 (no public server)."""
import base64
import hashlib
import json
import os
import shutil
import signal
import subprocess
import time
import uuid
from pathlib import Path

JEWEL_ROOT = Path('/content/jewel-lab')
JEWEL_CACHE = Path('/content/drive/MyDrive/Jewel_Trellis2_Cache')
JEWEL_TOOLS = Path('/content/jewel-trellis2-tools')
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
    assert 0 <= job['maskInset'] <= 0.35 and len(job['stones']) <= 300
    assert not (directory / 'request.json').exists(), 'Job already started; queue a fresh test'
    if any(item['process'].poll() is None for item in JEWEL_PROCESSES.values()):
        raise RuntimeError('Another test is running')
    (directory / 'original.png').write_bytes(base64.b64decode(job.pop('original'), validate=True))
    for image in job.pop('views', []):
        assert image['name'] in ['front', 'side', 'top', 'rear']
        (directory / (image['name'] + '.png')).write_bytes(base64.b64decode(image['data'], validate=True))
    (directory / 'request.json').write_text(json.dumps(job))
    worker = JEWEL_TOOLS / 'trellis2_worker.py'
    assert worker.is_file(), 'Run the worker setup cell first'
    env = os.environ.copy()
    try:
        from google.colab import userdata
        hf_token = userdata.get('HF_TOKEN')
        if hf_token:
            env['HF_TOKEN'] = hf_token
    except Exception:
        pass
    env.update(
        PYTHONDONTWRITEBYTECODE='1',
        PYTHONPATH=f'/content/TRELLIS.2:{JEWEL_TOOLS}',
        HF_HOME='/content/hf-cache',
        TORCH_HOME=str(JEWEL_CACHE / 'torch'),
        U2NET_HOME=str(JEWEL_CACHE / 'rembg'),
        CUDA_HOME='/content/jewel-trellis2-env',
        OPENCV_IO_ENABLE_OPENEXR='1',
        PYTORCH_CUDA_ALLOC_CONF='expandable_segments:True',
    )
    env['PATH'] = '/content/jewel-trellis2-env/bin:' + env.get('PATH', '')
    env['LD_LIBRARY_PATH'] = '/content/jewel-trellis2-env/lib:' + env.get('LD_LIBRARY_PATH', '')
    with (directory / 'inference.log').open('w') as log:
        process = subprocess.Popen(
            ['/content/jewel-trellis2-env/bin/python', '-u', str(worker), str(directory)],
            env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
        )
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
        return {'status': 'processing', 'stage': report.get('stage', 'Starting TRELLIS.2')}
    if item['process'].returncode or report.get('status') != 'completed':
        return {'status': 'failed', 'error': report.get('error') or (directory / 'inference.log').read_text(errors='replace')[-2000:]}
    model = (directory / 'metal.glb').read_bytes()
    if not item.get('archived'):
        archive = JEWEL_CACHE / 'lab-tests' / job_id
        try:
            shutil.copytree(directory, archive, dirs_exist_ok=True)
            item['archived'] = str(archive)
        except Exception as error:
            item['archived'] = 'Drive archive failed: ' + str(error)
    return {'status': 'completed', 'report': report, 'bytes': len(model),
            'sha256': hashlib.sha256(model).hexdigest(), 'archive': item['archived']}

def jewel_read(job_id, name, offset=0, size=180000):
    assert name in ['metal.glb', 'processed-0.png', 'stone-mask.png', 'inference.log']
    assert 0 <= offset and 0 < size <= 240000
    with (jewel_directory(job_id) / name).open('rb') as stream:
        stream.seek(offset)
        return {'offset': offset, 'data': base64.b64encode(stream.read(size)).decode()}

JEWEL_CACHE.mkdir(parents=True, exist_ok=True)
(JEWEL_CACHE / 'ready.json').write_text(json.dumps({'engine': 'trellis2', 'readyAt': time.time()}))
print('JEWEL_READY: SAM 2 + TRELLIS.2 MCP transfer functions loaded; waiting for local relay.')
'''


def build() -> Path:
    cells = [
        cell(
            "markdown",
            "# Jewel — Colab Pro (`sparklesmagnus@gmail.com`) SAM 2 + TRELLIS.2\n\n"
            "1. Select **Runtime → Change runtime type → L4 GPU** (22.5 GB, ~5 units/hr) or **A100 GPU** (40 GB, ~13 units/hr).\n"
            "2. Save a copy to `sparklesmagnus@gmail.com` Drive, then run all 4 cells in order.\n"
            "3. Copy this notebook's `https://colab.research.google.com/drive/...` URL and run locally:\n"
            "   `npm run colab -- https://colab.research.google.com/drive/YOUR_NOTEBOOK_ID`\n"
            "4. **Disconnect and delete runtime** as soon as your test batch finishes to conserve compute units.\n",
        ),
        cell(
            "code",
            "import torch\n"
            "from google.colab import drive\n"
            "assert torch.cuda.is_available(), 'Select an L4 or A100 GPU runtime first.'\n"
            "props = torch.cuda.get_device_properties(0)\n"
            "vram = props.total_memory / (1024**3)\n"
            "print(f'GPU: {props.name} | VRAM: {vram:.1f} GiB | CUDA: {torch.version.cuda}')\n"
            "assert vram >= 19.0, f'TRELLIS.2 requires >=20 GiB VRAM (L4/A100); got {props.name} ({vram:.1f} GiB)'\n"
            "drive.mount('/content/drive')\n",
        ),
        cell(
            "code",
            "%%bash\n"
            "set -euo pipefail\n"
            "mkdir -p /content/drive/MyDrive/Jewel_Trellis2_Cache/{hf,torch,rembg}\n"
            "export HF_HOME=/content/drive/MyDrive/Jewel_Trellis2_Cache/hf\n"
            "export TORCH_HOME=/content/drive/MyDrive/Jewel_Trellis2_Cache/torch\n"
            "export U2NET_HOME=/content/drive/MyDrive/Jewel_Trellis2_Cache/rembg\n"
            "export PYTHONNOUSERSITE=1\n"
            "ARCHIVE=/content/drive/MyDrive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz\n"
            "if [ ! -x /content/jewel-trellis2-env/bin/python ] && [ -f \"$ARCHIVE\" ]; then\n"
            "  echo 'Restoring cached TRELLIS.2 Python 3.10 + CUDA 12.4 env from Drive...'\n"
            "  tar -xzf \"$ARCHIVE\" -C /content\n"
            "fi\n"
            "# Isolated Python 3.10 + CUDA 12.4 + PyTorch 2.6.0 env (avoids Colab Python 3.13 / CUDA 13.0 ABI breaks)\n"
            "if [ ! -x /content/micromamba ]; then\n"
            "  curl -Ls https://micro.mamba.pm/api/micromamba/linux-64/latest | tar -xvj -C /content bin/micromamba --strip-components=1\n"
            "fi\n"
            "if [ ! -x /content/jewel-trellis2-env/bin/python ]; then\n"
            "  /content/micromamba create -y -p /content/jewel-trellis2-env -c nvidia/label/cuda-12.4.1 -c conda-forge \\\n"
            "    python=3.10 pip ninja cuda-toolkit=12.4.1 gcc_linux-64=11 gxx_linux-64=11\n"
            "fi\n"
            "export PATH=/content/jewel-trellis2-env/bin:$PATH\n"
            "export CUDA_HOME=/content/jewel-trellis2-env\n"
            "export LD_LIBRARY_PATH=/content/jewel-trellis2-env/lib:${LD_LIBRARY_PATH:-}\n"
            "export CC=/content/jewel-trellis2-env/bin/x86_64-conda-linux-gnu-gcc\n"
            "export CXX=/content/jewel-trellis2-env/bin/x86_64-conda-linux-gnu-g++\n"
            "export CUDAHOSTCXX=$CXX\n"
            "export TORCH_CUDA_ARCH_LIST='8.0;8.9'\n"
            "export MAX_JOBS=4\n"
            "export PIP_NO_BUILD_ISOLATION=1\n"
            "python -c 'import torch; assert torch.__version__.startswith(\"2.6.\")' 2>/dev/null || \\\n"
            "  pip install -q torch==2.6.0 torchvision==0.21.0 --index-url https://download.pytorch.org/whl/cu124\n"
            "pip install -q rembg onnxruntime-gpu trimesh sam2 huggingface_hub packaging wheel setuptools\n"
            "python -c 'import flash_attn' 2>/dev/null || {\n"
            "  ABI=$(python -c 'import torch; print(\"TRUE\" if torch._C._GLIBCXX_USE_CXX11_ABI else \"FALSE\")')\n"
            "  pip install -q \"https://github.com/Dao-AILab/flash-attention/releases/download/v2.7.3/flash_attn-2.7.3+cu12torch2.6cxx11abi${ABI}-cp310-cp310-linux_x86_64.whl\"\n"
            "}\n"
            "if [ ! -d /content/TRELLIS.2 ]; then\n"
            "  git clone -b main https://github.com/microsoft/TRELLIS.2.git --recursive /content/TRELLIS.2\n"
            "fi\n"
            "cd /content/TRELLIS.2\n"
            "rm -rf /tmp/extensions\n"
            ". ./setup.sh --basic --nvdiffrast --nvdiffrec --cumesh --o-voxel --flexgemm\n"
            "python -c 'import torch, flash_attn, cumesh, o_voxel, flex_gemm, nvdiffrast, sam2; print(\"ENV_PROBES_OK\", torch.__version__, torch.version.cuda)'\n",
        ),
        cell(
            "code",
            "from pathlib import Path\n"
            "tools = Path('/content/jewel-trellis2-tools')\n"
            "tools.mkdir(parents=True, exist_ok=True)\n"
            f"(tools / 'trellis2_conditioning.py').write_text({CONDITIONING_SRC!r}, encoding='utf-8')\n"
            f"(tools / 'trellis2_worker.py').write_text({WORKER_SRC!r}, encoding='utf-8')\n"
            "print('Wrote SAM 2 + TRELLIS.2 worker tools to', tools)\n",
        ),
        cell("code", NOTEBOOK_RUNTIME_CELL),
    ]

    notebook = {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
            "language_info": {"name": "python"},
            "accelerator": "GPU",
        },
        "cells": cells,
    }
    out = ROOT / "experiments/trellis/Jewelry_Lab_Trellis2_Pro.ipynb"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(notebook, indent=2), encoding="utf-8")
    return out


if __name__ == "__main__":
    path = build()
    print("Generated:", path)
