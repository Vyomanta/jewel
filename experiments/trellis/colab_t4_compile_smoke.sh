set -euo pipefail
export CUDA_HOME=/content/jewel-cuda118
export PATH="/content/jewel-trellis-env/bin:$CUDA_HOME/bin:$PATH"
export LD_LIBRARY_PATH="$CUDA_HOME/lib:$CUDA_HOME/lib64${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export CC="$CUDA_HOME/bin/x86_64-conda-linux-gnu-gcc"
export CXX="$CUDA_HOME/bin/x86_64-conda-linux-gnu-g++"
export CUDAHOSTCXX="$CXX"
export TORCH_CUDA_ARCH_LIST=7.5
mkdir -p /content/jewel-logs
"$CUDA_HOME/bin/nvcc" --version | tee /content/jewel-logs/nvcc.txt
grep -q 'release 11.8' /content/jewel-logs/nvcc.txt
cat > /content/jewel-logs/cuda-smoke.cu <<'CUDA'
#include <cuda_runtime.h>
#include <cstdio>
__global__ void set_value(int* out) { *out = 42; }
int main() {
    int *device = nullptr, host = 0;
    cudaError_t error = cudaMalloc(&device, sizeof(int));
    if (error != cudaSuccess) { std::fprintf(stderr, "%s\n", cudaGetErrorString(error)); return 1; }
    set_value<<<1, 1>>>(device);
    error = cudaDeviceSynchronize();
    if (error == cudaSuccess) error = cudaMemcpy(&host, device, sizeof(int), cudaMemcpyDeviceToHost);
    cudaFree(device);
    if (error != cudaSuccess) { std::fprintf(stderr, "%s\n", cudaGetErrorString(error)); return 2; }
    if (host != 42) return 3;
    std::puts("CUDA 11.8 compiled kernel executed successfully on the allocated GPU");
    return 0;
}
CUDA
"$CUDA_HOME/bin/nvcc" -ccbin "$CXX" -arch=sm_75 /content/jewel-logs/cuda-smoke.cu -o /content/jewel-logs/cuda-smoke 2>&1 | tee /content/jewel-logs/cuda-compile.log
/content/jewel-logs/cuda-smoke | tee /content/jewel-logs/cuda-execution.txt
/content/jewel-trellis-env/bin/python - <<'PY'
import json, platform, subprocess
from pathlib import Path
import torch
report = {
    "python": platform.python_version(),
    "torch": torch.__version__,
    "torch_cuda_build": torch.version.cuda,
    "gpu": torch.cuda.get_device_name(0),
    "nvcc": subprocess.check_output(["/content/jewel-cuda118/bin/nvcc", "--version"], text=True),
    "cuda_compiled_kernel": "passed",
    "native_trellis_dependencies": "not_installed_by_this_notebook",
    "trellis_inference": "not_run",
}
Path("/content/jewel-toolchain-report.json").write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))
PY
