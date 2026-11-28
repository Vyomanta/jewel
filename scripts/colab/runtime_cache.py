"""Cache the tested /content environment in Drive; restore to the SAME paths.

No Drive mounts, credentials, studies or model weights are included. Restores
remain conditional on the setup sources, Linux ABI and real GPU smoke tests.
"""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import posixpath
import shutil
import subprocess
import tarfile
import tempfile
import time
import uuid

ROOTS = ('jewel-trellis-env', 'jewel-cuda118', 'jewel-trellis-src')
SCRIPTS = ('colab_t4_base_install.sh', 'colab_t4_base_probe.sh',
           'colab_t4_install_toolchain.sh', 'colab_t4_compile_smoke.sh',
           'colab_t4_pin_source.sh', 'colab_t4_mesh_dependencies.sh')
MAX_BYTES = 40 * 1024**3


def digest(path):
    value = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(8 * 1024**2), b''):
            value.update(block)
    return value.hexdigest()


def identity(tools):
    return {'schema': 1, 'machine': platform.machine(), 'system': platform.system(),
            'libc': list(platform.libc_ver()),
            'os_release': Path('/etc/os-release').read_text(),
            'gpu_target': 'T4-sm75', 'prefix': '/content',
            'sources': {name: digest(Path(tools) / name) for name in SCRIPTS},
            'cache_code': digest(Path(tools) / 'runtime_cache.py')}


def cache_key(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()[:24]


def checked_member(member, destination):
    """Only environment roots, with links contained in the restored tree."""
    name = PurePosixPath(member.name)
    if name.is_absolute() or '..' in name.parts or not name.parts or name.parts[0] not in ROOTS:
        raise ValueError('Unexpected archive path: ' + member.name)
    if not (member.isfile() or member.isdir() or member.issym() or member.islnk()):
        raise ValueError('Unsupported archive entry: ' + member.name)
    if member.issym() or member.islnk():
        link = member.linkname
        if link.startswith('/content/'):
            target = posixpath.normpath(link[len('/content/'):])
        elif link.startswith('/'):
            raise ValueError('External absolute archive link: ' + member.name)
        elif member.issym():
            target = posixpath.normpath(posixpath.join(posixpath.dirname(member.name), link))
        else:
            target = posixpath.normpath(link)
        if target.split('/')[0] not in ROOTS:
            raise ValueError('Archive link leaves environment roots: ' + member.name)
        member = member.replace(linkname=(posixpath.relpath(target, posixpath.dirname(member.name))
                                          if member.issym() else target))
    # Python's data filter additionally rejects links through previous members.
    return tarfile.data_filter(member, destination)


def validate(tools, content=Path('/content')):
    env = os.environ.copy()
    env.update(PYTHONPATH=str(content / 'jewel-trellis-src'), PYTHONDONTWRITEBYTECODE='1',
               ATTN_BACKEND='xformers', SPARSE_ATTN_BACKEND='xformers', SPCONV_ALGO='native')
    python = content / 'jewel-trellis-env/bin/python'
    subprocess.run([str(python), '-m', 'pip', 'check'], check=True, env=env)
    for script in ('colab_t4_base_probe.sh', 'colab_t4_compile_smoke.sh'):
        subprocess.run(['bash', str(Path(tools) / script)], check=True, env=env)
    code = '''import inspect, json
from pathlib import Path
import torch, kaolin, spconv, utils3d
from trellis.pipelines import TrellisImageTo3DPipeline
assert 'T4' in torch.cuda.get_device_name(0)
assert torch.cuda.get_device_capability(0) == (7, 5)
assert kaolin.__version__ == '0.17.0'
assert spconv.__version__ == '2.3.8'
report = {'pipeline_import': 'passed', 'pipeline_source': inspect.getfile(TrellisImageTo3DPipeline),
 'run_multi_image': str(inspect.signature(TrellisImageTo3DPipeline.run_multi_image)),
 'torch': torch.__version__, 'cuda': torch.version.cuda, 'kaolin': kaolin.__version__,
 'spconv': spconv.__version__, 'trellis_inference': 'not_run'}
Path('/content/jewel-mesh-import-report.json').write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))
'''
    subprocess.run([str(python), '-c', code], check=True, env=env)


def save(cache_dir, signature, content=Path('/content')):
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    key = cache_key(signature)
    manifest_path = cache_dir / (key + '.json')
    # Keep a previously published generation. Publishing always follows validation.
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text())
        archive = cache_dir / Path(manifest['archive']).name
        if (manifest.get('identity') == signature and archive.is_file()
                and archive.stat().st_size == manifest.get('bytes')
                and digest(archive) == manifest.get('sha256')):
            print('Environment cache already saved and checksum verified.', flush=True)
            return
    generation = key + '-' + uuid.uuid4().hex + '.tar.gz'
    print('Saving environment archive to Drive (one-time copy; several GB).', flush=True)
    with tempfile.TemporaryDirectory(prefix='jewel-cache-save-', dir=content) as temp:
        archive = Path(temp) / generation
        with tarfile.open(archive, 'w:gz', compresslevel=1, dereference=False) as bundle:
            for name in ROOTS:
                bundle.add(content / name, arcname=name)
        checksum = digest(archive)
        pending = cache_dir / (generation + '.partial')
        shutil.copyfile(archive, pending)
        if digest(pending) != checksum:
            raise RuntimeError('Drive environment archive checksum mismatch')
        pending.rename(cache_dir / generation)
        manifest = {'identity': signature, 'archive': generation, 'sha256': checksum,
                    'bytes': archive.stat().st_size, 'saved_at': time.time()}
        temporary = cache_dir / (key + '-' + uuid.uuid4().hex + '.json.partial')
        temporary.write_text(json.dumps(manifest, indent=2))
        temporary.replace(manifest_path)
    print('ENVIRONMENT_CACHE_SAVED', flush=True)


def restore(cache_dir, signature, content=Path('/content')):
    cache_dir = Path(cache_dir)
    manifest_path = cache_dir / (cache_key(signature) + '.json')
    if not manifest_path.exists():
        return False
    manifest = json.loads(manifest_path.read_text())
    name = manifest['archive']
    if manifest.get('identity') != signature or Path(name).name != name or not name.endswith('.tar.gz'):
        raise ValueError('Environment cache identity or filename mismatch')
    if not 0 < manifest['bytes'] <= MAX_BYTES:
        raise ValueError('Environment cache size is invalid')
    source = cache_dir / name
    if source.stat().st_size != manifest['bytes']:
        raise ValueError('Incomplete environment cache')
    if shutil.disk_usage(content).free < manifest['bytes'] + 1024**3:
        raise RuntimeError('Not enough local disk space to copy the environment cache')
    # Never overwrite an existing or partly installed environment.
    if any((content / root).exists() or (content / root).is_symlink() for root in ROOTS):
        return False
    print('Restoring saved environment from Drive; no package installation.', flush=True)
    with tempfile.TemporaryDirectory(prefix='jewel-cache-restore-', dir=content) as temp:
        archive = Path(temp) / name
        shutil.copyfile(source, archive)
        if digest(archive) != manifest['sha256']:
            raise ValueError('Environment archive checksum mismatch')
        stage = Path(temp) / 'stage'
        stage.mkdir()
        with tarfile.open(archive, 'r:gz') as bundle:
            members = bundle.getmembers()
            size = sum(item.size for item in members)
            if size > MAX_BYTES or shutil.disk_usage(content).free < size + 1024**3:
                raise RuntimeError('Environment archive exceeds available disk space')
            bundle.extractall(stage, members=members, filter=checked_member)
        for root in ROOTS:
            if not (stage / root).is_dir() or (stage / root).is_symlink():
                raise ValueError('Environment archive is missing a required directory')
        for root in ROOTS:
            (stage / root).rename(content / root)
    return True


def prepare(project, tools, use_cache=True, content=Path('/content')):
    started = time.monotonic()
    content = Path(content)
    signature = identity(tools)
    cache_dir = Path(project) / 'trellis_cache/environments'
    restored = False
    if use_cache and not any((content / name).exists() for name in ROOTS):
        try:
            restored = restore(cache_dir, signature, content)
        except (OSError, ValueError, tarfile.TarError, RuntimeError) as error:
            print('Cache unavailable; using normal setup:', error, flush=True)
    existing = all((content / name).is_dir() for name in ROOTS)
    if existing:
        # Failed GPU/ABI checks are blocking, never a substitute JEWEL_READY.
        # Preserve the environment for diagnosis rather than deleting user files.
        validate(tools, content)
        mode = 'restored' if restored else 'existing-runtime'
    else:
        for script in SCRIPTS:
            subprocess.run(['bash', str(Path(tools) / script)], check=True)
        validate(tools, content)
        mode = 'installed'
    setup_seconds = round(time.monotonic() - started, 3)
    if not restored:
        try:
            save(cache_dir, signature, content)
        except (OSError, ValueError, tarfile.TarError, RuntimeError) as error:
            print('Setup passed, but saving the optional Drive cache failed:', error, flush=True)
    report = {'mode': mode, 'setup_seconds': setup_seconds,
              'total_seconds': round(time.monotonic() - started, 3),
              'inference': 'not_run'}
    (content / 'jewel-environment-cache-report.json').write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2), flush=True)
    return report
