"""Independent exported-mesh checks and previews; no manufacturing certification."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import numpy as np
import trimesh

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('directory', type=Path)
parser.add_argument('--renderer', type=Path, required=True)
args = parser.parse_args()
reports = []
for path in sorted(args.directory.glob('*.glb')):
    mesh = trimesh.load(path, force='mesh', process=False)
    components = mesh.split(only_watertight=False)
    report = {
        'file': path.name, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
        'vertices': len(mesh.vertices), 'faces': len(mesh.faces),
        'finite_vertices': bool(np.isfinite(mesh.vertices).all()),
        'valid_face_indices': bool(mesh.faces.min() >= 0 and mesh.faces.max() < len(mesh.vertices)),
        'connected_components': len(components),
        'largest_component_face_counts': sorted([len(c.faces) for c in components], reverse=True)[:10],
        'watertight': bool(mesh.is_watertight), 'winding_consistent': bool(mesh.is_winding_consistent),
        'euler_number': int(mesh.euler_number),
        'bounds_uncalibrated_model_units': mesh.bounds.tolist(),
        'manufacturing_ready': False,
        'unchecked': ['self intersections', 'physical scale', 'setting support', 'minimum wall thickness', 'photo accuracy'],
    }
    reports.append(report)
    (args.directory / 'mesh-inspection.json').write_text(json.dumps(reports, indent=2))
    result = subprocess.run([sys.executable, str(args.renderer), str(path), str(path.with_suffix('.review.png'))],
                            capture_output=True, text=True, timeout=120)
    report['preview_returncode'] = result.returncode
    report['preview_log'] = (result.stdout + result.stderr)[-1000:]
    (args.directory / 'mesh-inspection.json').write_text(json.dumps(reports, indent=2))
    print(json.dumps(report), flush=True)
