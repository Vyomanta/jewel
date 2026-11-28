import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class WorkerMaskTests(unittest.TestCase):
    def test_actual_misaligned_mask_stops_before_loading_models(self):
        worker=Path(__file__).resolve().parents[1]/'trellis_worker.py'
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            job={'mode':'single','stones':[{'id':'G001','box':[527,396,741,625],
                'contour':[[511,528],[547,574],[603,617],[664,615],[714,563],
                           [733,508],[710,448],[655,411],[597,403],[545,442],[518,483]]}]}
            (root/'request.json').write_text(json.dumps(job))
            result=subprocess.run([sys.executable,str(worker),str(root)],capture_output=True,text=True,timeout=10)
            report=json.loads((root/'result.json').read_text())
            self.assertNotEqual(result.returncode,0)
            self.assertEqual(report['status'],'failed')
            self.assertIn('outside the gemstone box',report['error'])
            self.assertNotIn('loadSeconds',report)


if __name__=='__main__':
    unittest.main()
