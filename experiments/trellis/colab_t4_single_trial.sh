#!/usr/bin/env bash
set -euo pipefail
export PATH="/content/jewel-trellis-env/bin:/content/jewel-cuda118/bin:$PATH"
export CUDA_HOME=/content/jewel-cuda118
export LD_LIBRARY_PATH="$CUDA_HOME/lib:$CUDA_HOME/lib64${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export CC="$CUDA_HOME/bin/x86_64-conda-linux-gnu-gcc"
export CXX="$CUDA_HOME/bin/x86_64-conda-linux-gnu-g++"
export CUDAHOSTCXX="$CXX"
export ATTN_BACKEND=xformers SPARSE_ATTN_BACKEND=xformers SPCONV_ALGO=native
export TORCH_CUDA_ARCH_LIST=7.5 MAX_JOBS=2
export PYTHONUNBUFFERED=1
export PYTHONDONTWRITEBYTECODE=1
JEWEL_PROJECT=/content/drive/MyDrive/RoyalBrilliance_VisionToCAD
export TORCH_HOME="$JEWEL_PROJECT/trellis_cache/torch"
export U2NET_HOME="$JEWEL_PROJECT/trellis_cache/rembg"
mkdir -p "$TORCH_HOME" "$U2NET_HOME"
python - <<'PY'
import json
from pathlib import Path
r = Path('/content/jewel-setup')
for name in ['mesh-status.json', 'checkpoint-stage.json']:
    report = json.loads((r / name).read_text())
    assert report['status'] == 'completed', (name, report)
PY
python /content/jewel-setup/single_image_smoke.py \
  --source /content/jewel-trellis-src \
  --checkpoint /content/jewel-checkpoint \
  --image "$JEWEL_PROJECT/experiments/solitaire_bezel/inputs/original.jpg" \
  --output "$JEWEL_PROJECT/experiments/solitaire_bezel/single-trial-001"
