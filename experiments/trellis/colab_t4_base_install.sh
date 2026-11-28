set -euo pipefail
mkdir -p /content/jewel-tools
if [ ! -x /content/jewel-tools/bin/micromamba ]; then
  curl -fLsS --retry 3 https://micro.mamba.pm/api/micromamba/linux-64/latest -o /content/jewel-tools/micromamba.tar.bz2
  tar -xjf /content/jewel-tools/micromamba.tar.bz2 -C /content/jewel-tools bin/micromamba
fi
export MAMBA_ROOT_PREFIX=/content/jewel-mamba
/content/jewel-tools/bin/micromamba --version
if [ ! -x /content/jewel-trellis-env/bin/python ]; then
  /content/jewel-tools/bin/micromamba create -y -p /content/jewel-trellis-env --override-channels -c conda-forge python=3.10 pip
fi
/content/jewel-trellis-env/bin/python -m pip install --only-binary=:all: numpy==1.26.4
/content/jewel-trellis-env/bin/python -m pip install --only-binary=:all: torch==2.4.0 torchvision==0.19.0 xformers==0.0.27.post2 --index-url https://download.pytorch.org/whl/cu118
/content/jewel-trellis-env/bin/python -m pip check
