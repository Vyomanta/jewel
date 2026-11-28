import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch

SCRIPT = Path(__file__).resolve().parents[1] / 'cache_checkpoint_to_drive.py'
spec = importlib.util.spec_from_file_location('drive_cache', SCRIPT)
cache = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cache)


class DriveCacheTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.payloads = {'pipeline.json': b'{"args":{}}', 'ckpts/test.safetensors': b'test-only-bytes'}
        self.files = [SimpleNamespace(rfilename=name, size=len(data),
                      lfs=SimpleNamespace(sha256=hashlib.sha256(data).hexdigest()))
                      for name, data in self.payloads.items()]
        self.api = Mock()
        self.api.model_info.return_value = SimpleNamespace(sha=cache.REVISION, siblings=self.files)
        self.hub = ModuleType('huggingface_hub')
        self.hub.HfApi = Mock(return_value=self.api)
        self.hub.snapshot_download = Mock(side_effect=self.download)
        self.patch = patch.dict(sys.modules, {'huggingface_hub': self.hub})
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def download(self, repo, revision, local_dir, max_workers):
        for name, data in self.payloads.items():
            target = Path(local_dir) / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)

    def run_cache(self, download):
        with contextlib.redirect_stdout(io.StringIO()):
            cache.run(self.root, download)

    def test_plan_does_not_download_or_write_cache(self):
        self.run_cache(False)
        self.hub.snapshot_download.assert_not_called()
        self.assertEqual(list(self.root.iterdir()), [])

    def test_completed_download_records_verified_files_without_claiming_inference(self):
        self.run_cache(True)
        report = json.loads((self.root / 'trellis_cache/checkpoint_manifest.json').read_text())
        self.assertEqual(report['revision'], cache.REVISION)
        self.assertEqual(report['trellis_inference'], 'not_run')
        self.assertTrue(all(item['upstream_sha256_verified'] for item in report['files']))
        self.hub.snapshot_download.assert_called_once()

    def test_wrong_revision_stops_before_download(self):
        self.api.model_info.return_value.sha = 'unexpected'
        with self.assertRaises(RuntimeError):
            self.run_cache(True)
        self.hub.snapshot_download.assert_not_called()

    def test_corrupt_file_cannot_produce_success_manifest(self):
        self.files[1].lfs.sha256 = '0' * 64
        with self.assertRaises(RuntimeError):
            self.run_cache(True)
        self.assertFalse((self.root / 'trellis_cache/checkpoint_manifest.json').exists())


if __name__ == '__main__':
    unittest.main()
