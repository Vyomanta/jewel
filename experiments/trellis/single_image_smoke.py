"""First real mesh-only inference; success still requires visual inspection."""
import argparse
import hashlib
import inspect
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import traceback


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--checkpoint', type=Path, required=True)
    parser.add_argument('--image', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    report_path = args.output / 'report.json'
    report = {'status': 'initializing', 'inference': 'not_run', 'seed': 42,
              'input_sha256': hashlib.sha256(args.image.read_bytes()).hexdigest(),
              'input_path': str(args.image), 'checkpoint_path': str(args.checkpoint)}

    def save():
        report_path.write_text(json.dumps(report, indent=2))
        print(json.dumps(report), flush=True)

    try:
        source = args.source.resolve()
        report['source_commit'] = subprocess.check_output(
            ['git', '-C', str(source), 'rev-parse', 'HEAD'], text=True).strip()
        if subprocess.check_output(['git', '-C', str(source), 'status', '--porcelain'], text=True).strip():
            raise RuntimeError('Require a clean official source checkout')
        os.environ.setdefault('ATTN_BACKEND', 'xformers')
        os.environ.setdefault('SPARSE_ATTN_BACKEND', 'xformers')
        os.environ.setdefault('SPCONV_ALGO', 'native')
        sys.path.insert(0, str(source))
        import torch
        from PIL import Image
        from trellis.pipelines import TrellisImageTo3DPipeline
        import trimesh
        pipeline_source = Path(inspect.getfile(TrellisImageTo3DPipeline)).resolve()
        if not pipeline_source.is_relative_to(source):
            raise RuntimeError('Imported pipeline is outside the selected checkout')
        assert torch.cuda.is_available(), 'CUDA unavailable'
        report.update(torch=torch.__version__, cuda=torch.version.cuda,
                      gpu=torch.cuda.get_device_name(0),
                      pipeline_source=str(pipeline_source),
                      run_multi_image_signature=str(inspect.signature(TrellisImageTo3DPipeline.run_multi_image)),
                      status='loading_checkpoint')
        save()
        started = time.perf_counter()
        pipeline = TrellisImageTo3DPipeline.from_pretrained(str(args.checkpoint))
        pipeline.cuda()
        report['load_seconds'] = time.perf_counter() - started
        with Image.open(args.image) as image:
            image = image.copy()
        # Save exactly the processed image actually supplied to the model.
        image = pipeline.preprocess_image(image)
        image.save(args.output / 'preprocessed.png')
        options = dict(seed=42, formats=['mesh'], preprocess_image=False,
                       sparse_structure_sampler_params={'steps': 12, 'cfg_strength': 7.5},
                       slat_sampler_params={'steps': 12, 'cfg_strength': 3})
        report.update(status='running', inference='running', settings=options)
        save()
        torch.cuda.synchronize()
        torch.cuda.reset_peak_memory_stats()
        started = time.perf_counter()
        with torch.inference_mode():
            outputs = pipeline.run(image, **options)
        torch.cuda.synchronize()
        report.update(inference_seconds=time.perf_counter() - started,
                      peak_allocated_vram_bytes=torch.cuda.max_memory_allocated(),
                      peak_reserved_vram_bytes=torch.cuda.max_memory_reserved())
        mesh = outputs['mesh'][0]
        vertices = mesh.vertices.detach().cpu().numpy()
        faces = mesh.faces.detach().cpu().numpy()
        import numpy as np
        if not len(vertices) or not len(faces) or not np.isfinite(vertices).all():
            raise ValueError('Empty or non-finite mesh')
        if faces.min() < 0 or faces.max() >= len(vertices):
            raise ValueError('Mesh has invalid face indices')
        working = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
        working.export(args.output / 'mesh.obj')
        working.export(args.output / 'mesh.glb')
        # Reload the exported file independently; neither check establishes visual quality.
        reloaded = trimesh.load(args.output / 'mesh.glb', force='scene')
        if not reloaded.geometry:
            raise ValueError('Exported GLB contains no geometry')
        report.update(status='generated_unreviewed', inference='completed',
                      vertex_count=len(vertices), face_count=len(faces),
                      bounds_model_units=working.bounds.tolist(),
                      is_watertight=bool(working.is_watertight),
                      glb_reloaded=True, units='uncalibrated_model_units',
                      manufacturing_ready=False)
        save()
    except Exception as error:
        report.update(status='failed', error_type=type(error).__name__, error=str(error),
                      traceback=traceback.format_exc())
        save()
        raise


if __name__ == '__main__':
    main()
