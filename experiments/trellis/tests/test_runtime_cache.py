import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[3] / 'scripts/colab/runtime_cache.py'
spec = importlib.util.spec_from_file_location('runtime_cache', SCRIPT)
cache = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cache)


class RuntimeCacheTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.content = self.root / 'content'
        self.content.mkdir()
        self.drive = self.root / 'drive'
        self.signature = {'schema': 1, 'sources': {'setup.sh': 'test'}, 'libc': ['glibc', '2.35']}

    def archive(self, entries):
        self.drive.mkdir()
        source = self.drive / 'test.tar.gz'
        with tarfile.open(source, 'w:gz') as bundle:
            for root in cache.ROOTS:
                directory = tarfile.TarInfo(root)
                directory.type = tarfile.DIRTYPE
                bundle.addfile(directory)
            for member, payload in entries:
                bundle.addfile(member, io.BytesIO(payload) if payload else None)
        manifest = {'identity': self.signature, 'archive': source.name,
                    'bytes': source.stat().st_size, 'sha256': cache.digest(source)}
        target = self.drive / (cache.cache_key(self.signature) + '.json')
        target.write_text(json.dumps(manifest))
        return source

    def test_round_trip_preserves_files_without_overwriting_existing_roots(self):
        for root in cache.ROOTS:
            (self.content / root).mkdir()
            (self.content / root / 'payload').write_bytes(root.encode())
        cache.save(self.drive, self.signature, self.content)
        self.assertFalse(cache.restore(self.drive, self.signature, self.content))
        target = self.root / 'fresh'
        target.mkdir()
        self.assertTrue(cache.restore(self.drive, self.signature, target))
        for root in cache.ROOTS:
            self.assertEqual((target / root / 'payload').read_bytes(), root.encode())

    def test_incomplete_drive_archive_never_creates_environment(self):
        source = self.archive([])
        source.write_bytes(source.read_bytes()[:-5])
        with self.assertRaisesRegex(ValueError, 'Incomplete'):
            cache.restore(self.drive, self.signature, self.content)
        self.assertEqual(list(self.content.iterdir()), [])

    def test_checksum_mismatch_never_extracts(self):
        source = self.archive([])
        data = bytearray(source.read_bytes())
        data[-1] ^= 1
        source.write_bytes(data)
        with self.assertRaisesRegex(ValueError, 'checksum'):
            cache.restore(self.drive, self.signature, self.content)
        self.assertEqual(list(self.content.iterdir()), [])

    def test_path_traversal_rejected(self):
        member = tarfile.TarInfo('../outside')
        member.size = 4
        self.archive([(member, b'evil')])
        with self.assertRaises(ValueError):
            cache.restore(self.drive, self.signature, self.content)
        self.assertFalse((self.root / 'outside').exists())
        self.assertEqual(list(self.content.iterdir()), [])

    def test_external_symlink_rejected(self):
        member = tarfile.TarInfo(cache.ROOTS[0] + '/escape')
        member.type = tarfile.SYMTYPE
        member.linkname = '/etc/passwd'
        self.archive([(member, b'')])
        with self.assertRaisesRegex(ValueError, 'External'):
            cache.restore(self.drive, self.signature, self.content)

    def test_absolute_internal_link_becomes_safe_relative_link(self):
        member = tarfile.TarInfo(cache.ROOTS[0] + '/lib/link')
        member.type = tarfile.SYMTYPE
        member.linkname = '/content/' + cache.ROOTS[1] + '/lib/target'
        # The conversion keeps the same destination after moving out of staging.
        converted = cache.checked_member(member, str(self.content))
        self.assertEqual(converted.linkname.replace('\\', '/'), '../../' + cache.ROOTS[1] + '/lib/target')

    def test_script_or_abi_change_selects_different_cache(self):
        self.archive([])
        changed = {**self.signature, 'libc': ['glibc', 'new']}
        self.assertFalse(cache.restore(self.drive, changed, self.content))

    def test_restored_environment_must_pass_live_checks_and_is_not_resaved(self):
        def restored(*args):
            for root in cache.ROOTS:
                (self.content / root).mkdir()
            return True
        with patch.object(cache, 'identity', return_value=self.signature), \
                patch.object(cache, 'restore', side_effect=restored), \
                patch.object(cache, 'validate') as check, \
                patch.object(cache, 'save') as save, \
                patch.object(cache.subprocess, 'run') as install:
            report = cache.prepare(self.drive, self.root, content=self.content)
        self.assertEqual(report['mode'], 'restored')
        check.assert_called_once()
        save.assert_not_called()
        install.assert_not_called()

    def test_failed_gpu_check_blocks_ready_and_cache_publication(self):
        for root in cache.ROOTS:
            (self.content / root).mkdir()
        with patch.object(cache, 'identity', return_value=self.signature), \
                patch.object(cache, 'validate', side_effect=RuntimeError('CUDA incompatible')), \
                patch.object(cache, 'save') as save:
            with self.assertRaisesRegex(RuntimeError, 'CUDA incompatible'):
                cache.prepare(self.drive, self.root, content=self.content)
        save.assert_not_called()
        self.assertFalse((self.content / 'jewel-environment-cache-report.json').exists())


if __name__ == '__main__':
    unittest.main()
