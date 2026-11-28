import base64
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
import uuid


class NotebookTransferTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.scope = {'__name__': 'notebook_transfer_test'}
        source = Path(__file__).resolve().parents[1] / 'notebook_runtime.py'
        exec(compile(source.read_text(), str(source), 'exec'), self.scope)
        self.scope['JEWEL_ROOT'] = Path(self.folder.name)
        self.job = str(uuid.uuid4())

    def test_binary_roundtrip_and_offset_validation(self):
        data = bytes(range(256)) * 1000
        receive = self.scope['jewel_receive']
        receive(self.job, 0, base64.b64encode(data[:180000]).decode())
        with self.assertRaises(ValueError):
            receive(self.job, 0, base64.b64encode(b'duplicate').decode())
        self.assertEqual(receive(self.job, 180000, base64.b64encode(data[180000:]).decode())['offset'], len(data))
        folder = Path(self.folder.name) / self.job
        (folder / 'metal.glb').write_bytes((folder / 'incoming.json').read_bytes())
        returned = b''.join(base64.b64decode(self.scope['jewel_read'](self.job, 'metal.glb', i)['data']) for i in range(0, len(data), 180000))
        self.assertEqual(hashlib.sha256(returned).digest(), hashlib.sha256(data).digest())

    def test_rejects_paths_and_unknown_artifact_names(self):
        with self.assertRaises(ValueError):
            self.scope['jewel_receive']('../escape', 0, '')
        with self.assertRaises(AssertionError):
            self.scope['jewel_read'](self.job, '../secret')

    def test_rejects_corrupt_payload_before_worker(self):
        self.scope['jewel_receive'](self.job, 0, base64.b64encode(b'{}').decode())
        with self.assertRaisesRegex(AssertionError, 'checksum'):
            self.scope['jewel_start'](self.job, '0' * 64)


if __name__ == '__main__':
    unittest.main()
