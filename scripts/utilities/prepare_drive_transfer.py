"""Prepare a new-account notebook and small local transfer archive."""
import ast
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[2]
EXPERIMENT = ROOT / 'experiments' / 'trellis'


def main():
    helper = (EXPERIMENT / 'cache_checkpoint_to_drive.py').read_text(encoding='utf-8')
    ast.parse(helper)
    intro = '''# Rebuild the TRELLIS cache in your NEW Google Drive

Sign into Colab with your new account. Run these three code cells in order. Select the new account again when mounting Google Drive. The notebook cannot independently verify the mounted account identity.

Cell 2 prints a pinned download plan. Cell 3 downloads several GB of official pretrained weights directly into MyDrive/RoyalBrilliance_VisionToCAD/trellis_cache and checks file sizes and available upstream hashes. Ensure sufficient Drive space before starting. A CPU runtime can perform this cache download; no GPU time is required.

This notebook leaves the older project and existing GPU environment unchanged. It does not archive a Python environment, inject fake native modules, launch tunnels, download DINO conditioning weights, or perform inference. A cached checkpoint does not prove a working model.

Official model: https://huggingface.co/microsoft/TRELLIS-image-large
Download API: https://huggingface.co/docs/huggingface_hub/v0.26.5/guides/download
'''
    mount = '''from google.colab import drive
from pathlib import Path

# Choose the NEW account in Google's authorization dialog.
drive.mount('/content/drive', force_remount=True)
PROJECT_ROOT = Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD')
print('Target folder:', PROJECT_ROOT)
print('Confirm this mount belongs to your new account before the download cell.')
'''
    plan = '''import subprocess, sys
from pathlib import Path

CACHE_TOOLS = Path('/content/jewel-cache-tools')
CACHE_PYTHON = CACHE_TOOLS / 'bin/python'
if not CACHE_PYTHON.exists():
    subprocess.run([sys.executable, '-m', 'venv', str(CACHE_TOOLS)], check=True)
subprocess.run([str(CACHE_PYTHON), '-m', 'pip', 'install', 'huggingface_hub==0.26.5'], check=True)
CACHE_SCRIPT = Path('/content/jewel_cache_checkpoint.py')
'''
    plan += 'CACHE_SCRIPT.write_text(' + repr(helper) + ", encoding='utf-8')\n"
    plan += "subprocess.run([str(CACHE_PYTHON), str(CACHE_SCRIPT), '--root', str(PROJECT_ROOT)], check=True)\n"
    download = '''# Downloads into the account mounted above. No model inference is executed.
subprocess.run([str(CACHE_PYTHON), str(CACHE_SCRIPT), '--root', str(PROJECT_ROOT), '--download'], check=True)
'''
    cells = [{'cell_type': 'markdown', 'id': 'instructions', 'metadata': {},
              'source': intro.splitlines(keepends=True)}]
    for cell_id, code in [('mount-new-drive', mount), ('inspect-download', plan), ('cache-weights', download)]:
        ast.parse(code)
        cells.append({'cell_type': 'code', 'id': cell_id, 'metadata': {},
                      'execution_count': None, 'outputs': [], 'source': code.splitlines(keepends=True)})
    notebook = {'nbformat': 4, 'nbformat_minor': 5,
                'metadata': {'kernelspec': {'name': 'python3', 'display_name': 'Python 3'},
                             'language_info': {'name': 'python'}}, 'cells': cells}
    destination = EXPERIMENT / '01_new_account_drive_cache.ipynb'
    destination.write_text(json.dumps(notebook, indent=2) + '\n', encoding='utf-8')
    bundle = ROOT / 'artifacts' / 'drive-transfer'
    bundle.mkdir(parents=True, exist_ok=True)
    instructions = bundle / 'README.md'
    instructions.write_text('''# New Drive account setup

Open 01_new_account_drive_cache.ipynb in Colab while signed into the NEW account.
Run its three cells in order; choose the new account at Drive authorization.
Cell 2 prints the destination and download plan. Cell 3 downloads official model
files into Drive, verifies them, and saves a cache manifest. Share the final report
or first error. No GPU is required for downloading weights.

No files have been uploaded using the currently connected Codex Drive account,
which the user identified as a different account. This bundle contains code only,
not model weights, credentials or an archived environment. Old notebooks and
the source project were not copied wholesale or modified. Inference is not run.
''', encoding='utf-8')
    with zipfile.ZipFile(bundle / 'jewelry_new_drive_setup.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.write(destination, destination.name)
        archive.write(EXPERIMENT / 'cache_checkpoint_to_drive.py', 'cache_checkpoint_to_drive.py')
        archive.write(instructions, 'README.md')
    loaded = json.loads(destination.read_text())
    for cell in loaded['cells']:
        if cell['cell_type'] == 'code':
            ast.parse(''.join(cell['source']))
    print('Prepared cache notebook and transfer ZIP; notebook syntax validated. No Drive write or download performed.')


if __name__ == '__main__':
    main()
