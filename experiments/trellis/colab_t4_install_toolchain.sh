set -euo pipefail
export MAMBA_ROOT_PREFIX=/content/jewel-mamba
test -x /content/jewel-trellis-env/bin/python || { echo "Base environment missing: use the existing Colab session or rerun base setup."; exit 1; }
test -x /content/jewel-tools/bin/micromamba
mkdir -p /content/jewel-logs
/content/jewel-trellis-env/bin/python -c 'import torch; assert torch.__version__.split("+")[0] == "2.4.0"; assert torch.version.cuda == "11.8"; assert torch.cuda.is_available(); print("Existing base environment verified")'
/content/jewel-tools/bin/micromamba create -y -p /content/jewel-cuda118 --override-channels -c nvidia/label/cuda-11.8.0 -c conda-forge cuda-toolkit=11.8.0 gcc_linux-64=11 gxx_linux-64=11 make ninja cmake 2>&1 | tee /content/jewel-logs/toolchain-install.log
/content/jewel-cuda118/bin/nvcc --version
/content/jewel-cuda118/bin/x86_64-conda-linux-gnu-g++ --version
/content/jewel-tools/bin/micromamba list -p /content/jewel-cuda118 --explicit > /content/jewel-logs/toolchain-packages.txt
