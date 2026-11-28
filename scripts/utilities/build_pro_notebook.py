"""Build a self-contained fresh-account notebook from the actual verified scripts."""
import ast
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXPERIMENT = ROOT / 'experiments/trellis'


def build():
    cells = []
    def markdown(value):
        cells.append({'cell_type': 'markdown', 'metadata': {}, 'source': value.splitlines(True)})
    def code(value):
        ast.parse(value)
        cells.append({'cell_type': 'code', 'metadata': {}, 'source': value.splitlines(True), 'outputs': [], 'execution_count': None})
    markdown('''# Jewelry Lab — fresh Colab Pro setup

Sign into your Pro account. Choose **Runtime → Change runtime type → Python 3 → T4 GPU**, then run cells in order. This notebook includes all setup scripts. The first successful setup saves an environment archive in Drive; compatible fresh runtimes restore it instead of reinstalling. Initial installation, archive creation and checkpoint download can take time and use several GB of Drive space. Leave this notebook open during testing.

The laptop website performs image analysis and renders the views. Google's official Colab MCP connection lets the local relay send the selected input and return a fresh GLB automatically. No manual job ZIPs, public app tunnel, or GPU HTTP server is needed. The local connection must be attached to **this notebook** after setup. Do not run the legacy file-upload notebook at the same time.

Geometry and diamond positions remain experimental. Setup success alone is not evidence that reconstruction or stone placement works.
''')
    code('''from google.colab import drive
from pathlib import Path
import subprocess, json, hashlib, os

gpu = subprocess.run(['nvidia-smi', '--query-gpu=name,memory.total', '--format=csv,noheader'], capture_output=True, text=True)
if gpu.returncode:
    raise RuntimeError('Select a T4 GPU runtime before running setup.')
print('Allocated GPU:', gpu.stdout.strip())
if 'T4' not in gpu.stdout:
    raise RuntimeError('This reproducibility notebook targets the tested T4. Select T4; other GPUs require a separate environment check.')
drive.mount('/content/drive')
PROJECT = Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD')
TOOLS = Path('/content/jewel-notebook-tools')
TOOLS.mkdir(parents=True, exist_ok=True)
PROJECT.mkdir(parents=True, exist_ok=True)
print('Cache destination:', PROJECT)
''')
    names = ['colab_t4_base_install.sh', 'colab_t4_base_probe.sh', 'colab_t4_install_toolchain.sh',
             'colab_t4_compile_smoke.sh', 'colab_t4_pin_source.sh', 'colab_t4_mesh_dependencies.sh']
    sources = {name: (EXPERIMENT / name).read_text(encoding='utf-8') for name in names}
    sources['cache_checkpoint_to_drive.py'] = (EXPERIMENT / 'cache_checkpoint_to_drive.py').read_text(encoding='utf-8')
    for name in ['notebook_runtime.py', 'trellis_worker.py', 'runtime_cache.py']:
        sources[name] = (ROOT / 'scripts/colab' / name).read_text(encoding='utf-8')
    code('SOURCES = ' + repr(sources) + '''
for name, source in SOURCES.items():
    (TOOLS / name).write_text(source, encoding='utf-8')
print('Self-contained setup sources staged:', len(SOURCES))
''')
    markdown('''## Restore or install the GPU environment, then verify it
First use: install the tested environment, verify it and save a compressed archive in
`RoyalBrilliance_VisionToCAD/trellis_cache/environments` in your Drive. Later compatible
sessions: copy the archive to local `/content`, verify its checksum, restore to the
original paths and run actual CUDA/attention/native-import probes. The environment
does not execute from Drive. The cache excludes credentials, studies and model weights.

An unchanged active runtime reuses its installed environment. Linux/ABI or setup-source
changes use a new cache key. Missing/corrupt archives fall back to normal installation.
If a restored environment fails the real compatibility probes, stop and share the error;
do not skip the checks. Set `USE_ENVIRONMENT_CACHE = False` in a **fresh runtime** to
force installation. No restore timing has been measured yet.
''')
    code("USE_ENVIRONMENT_CACHE = True\nexec((TOOLS / 'runtime_cache.py').read_text(), globals())\nenvironment_report = prepare(PROJECT, TOOLS, use_cache=USE_ENVIRONMENT_CACHE)\n")
    markdown('## Download or reuse and verify official model weights\nThis writes only to the account mounted above. DINO and background-removal auxiliary weights can download on the first inference.\n')
    code("subprocess.run(['/content/jewel-trellis-env/bin/python', str(TOOLS / 'cache_checkpoint_to_drive.py'), '--root', str(PROJECT), '--download'], check=True)\n")
    markdown('## Ready for website tests\nRun this cell, leave the notebook open, and tell Codex **JEWEL_READY**. The local relay will attach through Google’s Colab MCP browser connection. Save this notebook to Drive and provide its Colab URL. The relay connects to that exact notebook before sending any input. Review each reconstruction request in the website.\n')
    code("exec((TOOLS / 'notebook_runtime.py').read_text(), globals())\nprint(json.dumps({'status': 'JEWEL_READY', 'pipelineImport': json.loads(Path('/content/jewel-mesh-import-report.json').read_text()), 'inference': 'not_run'}, indent=2))\n")
    notebook = {'nbformat': 4, 'nbformat_minor': 5, 'metadata': {'kernelspec': {'name': 'python3', 'display_name': 'Python 3'},
                'language_info': {'name': 'python'}, 'accelerator': 'GPU', 'colab': {'name': 'Jewelry_Lab_Pro_Fresh_Start.ipynb', 'gpuType': 'T4'}}, 'cells': cells}
    target = EXPERIMENT / 'Jewelry_Lab_Pro_Fresh_Start.ipynb'
    target.write_text(json.dumps(notebook, indent=2) + '\n', encoding='utf-8')
    # Run this in the already-open older notebook after its install completes.
    # It validates and snapshots that environment without reinstalling anything.
    save_script = '''from pathlib import Path
import time
project = Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD')
if not Path('/content/drive/MyDrive').is_dir():
    raise RuntimeError('Mount the intended account Drive in the notebook first.')
tools = Path('/content/jewel-cache-tools')
tools.mkdir(parents=True, exist_ok=True)
sources = ''' + repr({name: sources[name] for name in [*names, 'runtime_cache.py']}) + '''
for name, source in sources.items():
    (tools / name).write_text(source, encoding='utf-8')
exec((tools / 'runtime_cache.py').read_text(), globals())
started = time.monotonic()
validate(tools)
save(project / 'trellis_cache/environments', identity(tools))
print('Existing environment verified and saved. Seconds:', round(time.monotonic() - started, 3))
'''
    ast.parse(save_script)
    save_target = ROOT / 'artifacts/colab-setup/Jewel_Save_Environment.py'
    save_target.parent.mkdir(parents=True, exist_ok=True)
    save_target.write_text(save_script, encoding='utf-8')
    print(json.dumps({'notebook': str(target), 'cells': len(cells), 'sha256': hashlib.sha256(target.read_bytes()).hexdigest(), 'validation': 'all Python cells parse; Colab execution pending'}))
    return target


if __name__ == '__main__':
    build()
