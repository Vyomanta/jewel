"""Download and verify a pinned checkpoint; this does not run TRELLIS."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

REPO_ID = 'microsoft/TRELLIS-image-large'
REVISION = '25e0d31ffbebe4b5a97464dd851910efc3002d96'


def run(root, download=False):
    from huggingface_hub import HfApi, snapshot_download

    root = Path(root)
    info = HfApi().model_info(REPO_ID, revision=REVISION, files_metadata=True)
    if info.sha != REVISION:
        raise RuntimeError('Resolved checkpoint revision differs from the requested revision')
    files = info.siblings
    if not files or not any(f.rfilename == 'pipeline.json' for f in files):
        raise RuntimeError('Checkpoint metadata is missing pipeline.json')
    if any(f.size is None for f in files):
        raise RuntimeError('Cannot verify download sizes from incomplete model metadata')
    target = root / 'trellis_cache' / 'models' / 'TRELLIS-image-large' / REVISION
    print(json.dumps({'repo': REPO_ID, 'revision': REVISION, 'destination': str(target),
                      'file_count': len(files), 'download_gib': round(sum(f.size for f in files) / 2**30, 3),
                      'inference': 'not_run'}, indent=2))
    if not download:
        return
    manifest_path = root / 'trellis_cache' / 'checkpoint_manifest.json'
    if manifest_path.exists():
        existing = json.loads(manifest_path.read_text())
        if existing.get('revision') != REVISION or existing.get('repo') != REPO_ID:
            raise RuntimeError('Existing cache manifest belongs to another checkpoint; use a separate project folder')
    snapshot_download(REPO_ID, revision=REVISION, local_dir=str(target), max_workers=2)
    verified = []
    for item in files:
        path = target / item.rfilename
        if not path.is_file() or path.stat().st_size != item.size:
            raise RuntimeError(f'Missing or incomplete checkpoint file: {item.rfilename}')
        digest = hashlib.sha256()
        with path.open('rb') as stream:
            for chunk in iter(lambda: stream.read(8 * 1024 * 1024), b''):
                digest.update(chunk)
        sha = digest.hexdigest()
        lfs = getattr(item, 'lfs', None)
        expected = lfs.get('sha256') if isinstance(lfs, dict) else getattr(lfs, 'sha256', None)
        if expected and sha != expected:
            raise RuntimeError(f'Checkpoint hash mismatch: {item.rfilename}')
        verified.append({'path': item.rfilename, 'bytes': item.size, 'sha256': sha,
                         'upstream_sha256_verified': bool(expected)})
    report = {'status': 'checkpoint_cached_and_files_verified', 'repo': REPO_ID,
              'revision': REVISION, 'checkpoint_path': str(target), 'files': verified,
              'verified_at': datetime.now(timezone.utc).isoformat(),
              'conditioning_cache': 'not_preloaded', 'trellis_inference': 'not_run'}
    manifest_path.write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({'status': report['status'], 'manifest': str(manifest_path),
                      'verified_files': len(verified), 'trellis_inference': 'not_run'}, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--download', action='store_true')
    args = parser.parse_args()
    run(args.root, args.download)
