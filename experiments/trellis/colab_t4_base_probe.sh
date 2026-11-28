set -euo pipefail
export ATTN_BACKEND=xformers
export SPCONV_ALGO=native
/content/jewel-trellis-env/bin/python -u - <<'PY'
import json, platform
from pathlib import Path
import torch
import torchvision
import xformers
import xformers.ops as xops

report = {
    "python": platform.python_version(),
    "torch": torch.__version__,
    "torchvision": torchvision.__version__,
    "xformers": xformers.__version__,
    "torch_cuda_build": torch.version.cuda,
    "cuda_available": torch.cuda.is_available(),
}
assert torch.cuda.is_available(), "CUDA is unavailable in the isolated environment"
report["gpu"] = torch.cuda.get_device_name(0)
report["vram_gib"] = round(torch.cuda.get_device_properties(0).total_memory / 2**30, 2)
assert torch.__version__.split("+")[0] == "2.4.0"
assert torch.version.cuda == "11.8"
with torch.inference_mode():
    q = torch.randn((1, 64, 4, 64), device="cuda", dtype=torch.float16)
    result = xops.memory_efficient_attention(q, q, q)
    torch.cuda.synchronize()
    assert torch.isfinite(result).all().item(), "Non-finite attention output"
report["fp16_attention_smoke_test"] = "passed"
report["trellis_inference"] = "not_run"
Path("/content/jewel-base-report.json").write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))
print("BASE ENVIRONMENT CHECK ONLY. TRELLIS native dependencies and matching CUDA compiler are not installed yet.")
PY
