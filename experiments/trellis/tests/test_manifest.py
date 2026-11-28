import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'run.py'
spec = importlib.util.spec_from_file_location('trellis_experiment', SCRIPT)
experiment = importlib.util.module_from_spec(spec)
spec.loader.exec_module(experiment)


class ManifestTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        # Opaque bytes exercise manifest checks only, not image quality or inference.
        for index in range(6):
            (self.root / f'{index}.png').write_bytes(bytes([index]))
        self.manifest = self.root / 'manifest.json'
        self.data = {
            'checkpoint_revision': 'test-revision',
            'same_ring_reviewed': True, 'metal_masks_reviewed': True,
            'view_provenance': 'shared_proxy',
            'proxy_revision': 'test-proxy', 'view_labels': ['front', 'side', 'top', 'rear'],
            'inputs': {'A': ['0.png'], 'B': ['1.png'],
                       'C': ['2.png', '3.png', '4.png', '5.png']},
        }
        self.save()

    def save(self):
        self.manifest.write_text(json.dumps(self.data), encoding='utf-8')

    def test_paths_resolve_relative_to_manifest(self):
        result = experiment.validate_manifest(self.manifest)
        self.assertEqual(result['inputs']['A'], [self.root / '0.png'])

    def test_duplicate_views_rejected(self):
        self.data['inputs']['C'][3] = '2.png'
        self.save()
        with self.assertRaises(ValueError):
            experiment.validate_manifest(self.manifest)

    def test_missing_review_rejected(self):
        self.data['metal_masks_reviewed'] = False
        self.save()
        with self.assertRaises(ValueError):
            experiment.validate_manifest(self.manifest)

    def test_independent_synthetic_views_rejected(self):
        self.data['view_provenance'] = 'independently_generated'
        self.save()
        with self.assertRaises(ValueError):
            experiment.validate_manifest(self.manifest)

    def test_offline_report_never_claims_inference(self):
        output = self.root / 'output'
        subprocess.run([sys.executable, str(SCRIPT), '--manifest', str(self.manifest),
                        '--output', str(output)], check=True, capture_output=True)
        report = json.loads((output / 'report.json').read_text())
        self.assertEqual(report['status'], 'inputs_validated_only')
        self.assertEqual(len(report['runs']), 4)
        self.assertTrue(all(item['status'] == 'not_run' for item in report['runs']))


if __name__ == '__main__':
    unittest.main()
