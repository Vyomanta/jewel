"""Isolated TRELLIS v1 comparison. Default is offline manifest validation only."""
import argparse
import hashlib
import inspect
import json
from pathlib import Path
import subprocess
import sys
import time

MODES = ('stochastic', 'multidiffusion')


def validate_manifest(path):
    path = Path(path).resolve()
    data = json.loads(path.read_text(encoding='utf-8'))
    groups = data['inputs']
    if set(groups) != {'A', 'B', 'C'}:
        raise ValueError('Require exactly groups A, B, C')
    for group, count in [('A', 1), ('B', 1), ('C', 4)]:
        if len(groups[group]) != count:
            raise ValueError(f'{group} requires {count} images')
        groups[group] = [(path.parent / name).resolve() for name in groups[group]]
        if any(not name.is_file() for name in groups[group]):
            raise ValueError(f'{group}: image files missing')
    if len(set(groups['C'])) != 4:
        raise ValueError('C requires four distinct views')
    if data.get('same_ring_reviewed') is not True or data.get('metal_masks_reviewed') is not True:
        raise ValueError('Visual review of ring identity and masks required')
    if not data.get('checkpoint_revision'):
        raise ValueError('Record the exact checkpoint revision')
    if data.get('view_provenance') != 'shared_proxy':
        raise ValueError('C must be rendered from one shared metal-only proxy')
    if not data.get('proxy_revision') or data.get('view_labels') != ['front', 'side', 'top', 'rear']:
        raise ValueError('Record proxy revision and ordered front/side/top/rear views')
    return data


def write_report(path, report):
    path.write_text(json.dumps(report, indent=2), encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True,
                        help='New output directory; existing directories are rejected')
    parser.add_argument('--trellis-root', type=Path)
    parser.add_argument('--execute', action='store_true')
    parser.add_argument('--seed', type=int, default=42)
    args = parser.parse_args()
    data = validate_manifest(args.manifest)
    args.output.mkdir(parents=True, exist_ok=False)
    report_path = args.output / 'report.json'
    report = {'status': 'inputs_validated_only', 'seed': args.seed,
              'checkpoint_revision': data['checkpoint_revision'],
              'view_provenance': data.get('view_provenance'),
              'proxy_revision': data['proxy_revision'], 'view_labels': data['view_labels'],
              'input_review': data.get('input_review'),
              'inputs': {g: [{'path': str(p), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()}
                             for p in paths] for g, paths in data['inputs'].items()},
              'runs': [{'group': group, 'mode': mode, 'status': 'not_run'}
                       for group, mode in [('A', 'single'), ('B', 'single'),
                                           ('C', MODES[0]), ('C', MODES[1])]]}
    write_report(report_path, report)
    if not args.execute:
        print(f'Inputs validated; inference NOT RUN. Report: {report_path}')
        return
    try:
        if args.trellis_root is None:
            raise ValueError('--trellis-root required for deployed implementation identity')
        root = args.trellis_root.resolve()
        commit = subprocess.check_output(['git', '-C', str(root), 'rev-parse', 'HEAD'], text=True).strip()
        dirty = subprocess.check_output(['git', '-C', str(root), 'status', '--porcelain'], text=True).strip()
        if dirty:
            raise ValueError('TRELLIS checkout must be clean for reproducible comparison')
        sys.path.insert(0, str(root))
        import torch
        from PIL import Image
        from trellis.pipelines import TrellisImageTo3DPipeline
        source = Path(inspect.getfile(TrellisImageTo3DPipeline)).resolve()
        if not source.is_relative_to(root):
            raise ValueError('Imported TRELLIS does not belong to the selected checkout')
        multi = getattr(TrellisImageTo3DPipeline, 'run_multi_image', None)
        report['deployment'] = {'commit': commit, 'pipeline_source': str(source),
                                'source_sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
                                'run_multi_image': callable(multi),
                                'signature': str(inspect.signature(multi)) if callable(multi) else None,
                                'torch': torch.__version__, 'cuda': torch.version.cuda}
        if not torch.cuda.is_available():
            raise RuntimeError('CUDA is unavailable')
        report['deployment']['gpu'] = torch.cuda.get_device_name(0)
        report['deployment']['vram_bytes'] = torch.cuda.get_device_properties(0).total_memory
        write_report(report_path, report)
        # Require a locally downloaded, immutable snapshot. Never silently fetch latest weights.
        checkpoint = (args.manifest.resolve().parent / data['checkpoint_path']).resolve()
        if not checkpoint.is_dir():
            raise ValueError('checkpoint_path must point to the recorded local snapshot')
        pipeline = TrellisImageTo3DPipeline.from_pretrained(str(checkpoint))
        pipeline.cuda()
        for item in report['runs']:
            if item['group'] == 'C' and (not callable(multi) or 'mode' not in inspect.signature(multi).parameters):
                item['status'] = 'unsupported'
                write_report(report_path, report)
                continue
            item['status'] = 'running'
            write_report(report_path, report)
            images = []
            processed_dir = args.output / 'processed-inputs' / item['group']
            processed_dir.mkdir(parents=True, exist_ok=True)
            for index, path in enumerate(data['inputs'][item['group']]):
                with Image.open(path) as image:
                    processed = pipeline.preprocess_image(image.copy())
                    processed.save(processed_dir / f'{index}.png')
                    images.append(processed)
            item['preprocessing'] = 'Official pipeline.preprocess_image applied once; processed inputs preserved'
            options = dict(seed=args.seed, formats=['mesh'], preprocess_image=False,
                           sparse_structure_sampler_params={'steps': 12, 'cfg_strength': 7.5},
                           slat_sampler_params={'steps': 12, 'cfg_strength': 3})
            item['settings'] = options
            write_report(report_path, report)
            torch.cuda.synchronize()
            torch.cuda.reset_peak_memory_stats()
            started = time.perf_counter()
            with torch.inference_mode():
                outputs = (pipeline.run_multi_image(images, mode=item['mode'], **options)
                           if item['group'] == 'C' else pipeline.run(images[0], **options))
            torch.cuda.synchronize()
            item['elapsed_seconds'] = time.perf_counter() - started
            item['peak_allocated_vram_bytes'] = torch.cuda.max_memory_allocated()
            item['peak_reserved_vram_bytes'] = torch.cuda.max_memory_reserved()
            mesh = outputs['mesh'][0]
            vertices = mesh.vertices.detach().cpu().tolist()
            faces = mesh.faces.detach().cpu().tolist()
            import math
            if not vertices or not faces or any(not math.isfinite(v) for row in vertices for v in row):
                raise ValueError('Output mesh is empty or has invalid vertices')
            destination = args.output / f"{item['group']}-{item['mode']}.obj"
            with destination.open('w', encoding='utf-8') as stream:
                for x, y, z in vertices:
                    stream.write(f'v {x} {y} {z}\n')
                for a, b, c in faces:
                    stream.write(f'f {a + 1} {b + 1} {c + 1}\n')
            import trimesh
            export_mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
            glb = destination.with_suffix('.glb')
            export_mesh.export(glb)
            reloaded = trimesh.load(glb, force='scene')
            if not reloaded.geometry:
                raise ValueError('Exported GLB has no geometry')
            item.update(status='generated_unreviewed', artifact=str(destination),
                        glb_artifact=str(glb), glb_reloaded=True,
                        is_watertight=bool(export_mesh.is_watertight),
                        vertices=len(vertices), faces=len(faces), settings=options)
            del outputs, mesh
            torch.cuda.empty_cache()
            write_report(report_path, report)
        report['status'] = 'matrix_finished_requires_review'
        write_report(report_path, report)
    except Exception as error:
        for item in report['runs']:
            if item['status'] == 'running':
                item.update(status='failed', error_type=type(error).__name__, error=str(error))
        report.update(status='failed', error_type=type(error).__name__, error=str(error))
        write_report(report_path, report)
        raise


if __name__ == '__main__':
    main()
