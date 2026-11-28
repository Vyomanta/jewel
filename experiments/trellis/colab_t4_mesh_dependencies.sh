#!/usr/bin/env bash
# Mesh-only inference dependencies; does not install placeholder native modules.
set -euo pipefail
export PATH="/content/jewel-trellis-env/bin:$PATH"
mkdir -p /content/jewel-logs
cat > /content/jewel-logs/mesh-constraints.txt <<'EOF'
numpy==1.26.4
torch==2.4.0+cu118
torchvision==0.19.0+cu118
xformers==0.0.27.post2+cu118
EOF
python -m pip install -c /content/jewel-logs/mesh-constraints.txt \
  pillow==10.4.0 scipy==1.14.1 rembg==2.0.59 onnxruntime==1.20.1 \
  transformers==4.46.3 huggingface-hub==0.26.5 open3d==0.18.0 \
  plyfile==1.1 einops==0.8.0 easydict==1.13 tqdm==4.67.1 \
  opencv-python-headless==4.10.0.84 trimesh==4.5.3 \
  numba==0.60.0 spconv-cu118==2.3.8 ninja packaging setuptools wheel
python -m pip install -c /content/jewel-logs/mesh-constraints.txt \
  https://nvidia-kaolin.s3.us-east-2.amazonaws.com/torch-2.4.0_cu118/kaolin-0.17.0-cp310-cp310-linux_x86_64.whl
python -m pip install -c /content/jewel-logs/mesh-constraints.txt \
  git+https://github.com/EasternJournalist/utils3d.git@9a4eb15e4021b67b12c460c7057d642626897ec8
python -m pip check
python -m pip freeze > /content/jewel-logs/mesh-environment-freeze.txt
export PYTHONPATH=/content/jewel-trellis-src
export ATTN_BACKEND=xformers SPARSE_ATTN_BACKEND=xformers SPCONV_ALGO=native
python - <<'PY'
import inspect, json
from pathlib import Path
import torch, kaolin, spconv, utils3d
from trellis.pipelines import TrellisImageTo3DPipeline
report = {
    'pipeline_import': 'passed',
    'pipeline_source': inspect.getfile(TrellisImageTo3DPipeline),
    'run_multi_image': str(inspect.signature(TrellisImageTo3DPipeline.run_multi_image)),
    'torch': torch.__version__, 'cuda': torch.version.cuda,
    'kaolin': kaolin.__version__, 'spconv': spconv.__version__,
    'trellis_inference': 'not_run',
}
Path('/content/jewel-mesh-import-report.json').write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))
PY
