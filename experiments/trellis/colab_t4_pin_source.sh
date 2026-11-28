set -euo pipefail
export PATH="/content/jewel-trellis-env/bin:$PATH"
export ATTN_BACKEND=xformers
export SPARSE_ATTN_BACKEND=xformers
export SPCONV_ALGO=native
export MAX_JOBS=2
JEWEL_TRELLIS_COMMIT=193e0502b5cb3eb5997ec457d5340e95d09b158e
JEWEL_TRELLIS_ROOT=/content/jewel-trellis-src
if [ ! -e "$JEWEL_TRELLIS_ROOT" ]; then
  git clone --no-checkout https://github.com/microsoft/TRELLIS.git "$JEWEL_TRELLIS_ROOT"
  git -C "$JEWEL_TRELLIS_ROOT" checkout --detach "$JEWEL_TRELLIS_COMMIT"
fi
test -d "$JEWEL_TRELLIS_ROOT/.git"
test "$(git -C "$JEWEL_TRELLIS_ROOT" rev-parse HEAD)" = "$JEWEL_TRELLIS_COMMIT"
if [ -n "$(git -C "$JEWEL_TRELLIS_ROOT" status --porcelain)" ]; then
  echo "TRELLIS checkout has changes; stopping without overwriting them."
  exit 1
fi
git -C "$JEWEL_TRELLIS_ROOT" checkout --detach "$JEWEL_TRELLIS_COMMIT"
git -C "$JEWEL_TRELLIS_ROOT" submodule update --init --recursive
# Importing the upstream FlexiCubes submodule creates unignored bytecode caches.
# Exclude only Python bytecode in local Git metadata; keep source files untouched.
git -C "$JEWEL_TRELLIS_ROOT" submodule foreach --recursive \
  'mkdir -p "$(dirname "$(git rev-parse --git-path info/exclude)")"; printf "\n__pycache__/\n*.pyc\n" >> "$(git rev-parse --git-path info/exclude)"'
mkdir -p /content/jewel-logs
git -C "$JEWEL_TRELLIS_ROOT" submodule status --recursive > /content/jewel-logs/trellis-submodules.txt
/content/jewel-trellis-env/bin/python - <<'PY'
import ast, json, subprocess
from pathlib import Path
root = Path("/content/jewel-trellis-src")
source_path = root / "trellis/pipelines/trellis_image_to_3d.py"
source = source_path.read_text()
node = ast.parse(source)
cls = next(n for n in node.body if isinstance(n, ast.ClassDef) and n.name == "TrellisImageTo3DPipeline")
method = next(n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == "run_multi_image")
mode_arg = next(a for a in method.args.args if a.arg == "mode")
report = {
    "checkout_commit": subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip(),
    "run_multi_image_in_source": True,
    "mode_annotation": ast.get_source_segment(source, mode_arg.annotation),
    "runtime_pipeline_import": "not_run",
    "trellis_native_dependencies": "pending",
    "model_weights": "not_downloaded_by_this_script",
    "trellis_inference": "not_run",
}
Path("/content/jewel-trellis-source-report.json").write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))
print("SOURCE CHECK ONLY: native dependency installation and runtime API probe come next.")
PY
