# Laptop + Google Colab prototype plan

Updated 2026-11-18. The laptop remains the development/viewer machine and Colab supplies interactive GPU compute. Direct MCP execution has now passed attention, compiler, native import and actual TRELLIS single-/multi-image checks on the allocated T4. All four initial cases exported GLBs, but both four-view outputs have major geometry defects. Follow [experiment results](TRELLIS_EXPERIMENT_RESULTS.md) for current evidence. The dated preflight/setup sections below preserve the earlier sequence; a source/import pass alone is not a quality result.

## Start here

1. Open https://colab.research.google.com/ and upload `experiments/trellis/colab_preflight.ipynb` through File > Upload notebook.
2. Select a GPU using Runtime > Change runtime type. Use an available free allocation first; no paid resource purchase is assumed.
3. Run the environment cell. It reports actual GPU/VRAM, Python, PyTorch, CUDA compiler and free disk. Share the output so the installation can match the allocated runtime.
4. Check compatibility before downloading weights or running the official installer. Pin the TRELLIS checkout, checkpoint snapshot and compatible environment. Test one official single-image example before the ring matrix.
5. Prepare one reviewed solitaire photo and metal-only derivative. Build/render four metal-only front/side/top/rear views from one common proxy. Run A original, B metal-only, C stochastic and C multidiffusion with the existing experiment harness inside Colab.
6. Save reports and artifacts after each completed case; Colab storage/runtime is temporary. Download the output meshes for local Three.js/CAD assembly. Review the actual outputs before reporting feasibility.

## Resource and usage boundaries

Official TRELLIS v1 documents Linux and an NVIDIA GPU with at least 16 GB GPU memory. Colab GPU allocation, duration and quotas vary; even paid access does not guarantee a particular GPU. A memory-limited allocation may fail; inspect actual usable memory and run a small inference rather than assuming a GPU label proves capacity. Attention backend and native extension builds must match the GPU and CUDA/PyTorch environment. Do not install SAM 2 into the TRELLIS environment by default.

Use Colab interactively through its notebook for this first experiment. Do not plan the free runtime as a permanent app backend or rely on an external web UI/tunnel. Google documents restrictions on bypassing the notebook UI on free managed runtimes. Initial transfer is manual: upload inputs, run cells, download meshes/reports. This still lets us evaluate the full hybrid method before investing in an API worker.

The local laptop hosts the source code, blueprint validation, lightweight procedural CAD, viewer and final export. Gemini remains a separate hosted API requiring access; manual annotations can supply the first experiment. No Colab login, allocation, installation or inference has been performed by the agent in this milestone.

## First two days

Day 1: allocate and inspect Colab GPU; settle a compatible pinned environment; run a single-image smoke test; prepare original/metal-only inputs and shared-proxy views.

Day 2: run the A/B/C matrix, preserve errors and memory/time measurements, inspect shank/prongs and choose the reconstruction/fallback path. If environment setup cannot be completed, record that limitation explicitly and continue the independent local assembly work.

Sources checked 2026-11-17: [Colab FAQ](https://research.google.com/colaboratory/faq.html), [official TRELLIS prerequisites](https://github.com/microsoft/TRELLIS#-installation).

## Allocated T4 runtime — reported 2026-11-17

User-pasted preflight: Tesla T4, compute capability 7.5, 14.56 GiB usable VRAM, Python 3.13.16, PyTorch 2.14.1+cu130, driver 580.82.07, CUDA compiler 13.0.88, 112.54 GiB free disk. This is externally reported environment evidence; the agent has not executed anything inside that Colab session.

Next: run `experiments/trellis/colab_t4_base_setup.ipynb` in the allocated runtime. It creates a separate Python 3.10 environment and installs PyTorch 2.4.0, torchvision 0.19.0, and xFormers 0.0.27.post2 from the official CUDA 11.8 wheel index. It tests a small FP16 memory-efficient attention operation and saves a base report. This follows the older upstream installer baseline while preserving Colab's Python kernel.

Do not use the standard FlashAttention-2 installation on T4. Do not compile CUDA 11.8 extensions using the system CUDA 13 compiler. After the base test, prepare and verify a matching compiler/toolchain, pinned TRELLIS/native dependencies, API import probe, then a mesh-only single-image trial. A passing base test is not a capacity or reconstruction result. The T4 memory allocation is tight relative to the official 16 GB requirement, so record actual OOM behavior before attempting the four-case matrix. No GPU upgrade or paid allocation has been authorized.

## Base environment passed — user-reported

The isolated Python 3.10.22 / PyTorch 2.4.0+cu118 / xFormers 0.0.27.post2+cu118 FP16 attention test passed on the allocated T4. Deprecation FutureWarnings do not indicate that this test failed. TRELLIS inference remains not run.

Next run `experiments/trellis/colab_t4_toolchain_setup.ipynb` cells in order in the same runtime. It installs a separate CUDA 11.8 toolkit and GCC/G++ 11, compiles and executes a tiny sm_75 kernel, and checks out the official pinned TRELLIS source plus its submodules. Its source inspection reports multi-image API presence; runtime import is still pending native dependencies. No model weights are downloaded. Send the final two reports or the first error before the native-dependency stage.

CUDA packages use NVIDIA's cuda-11.8.0 channel label, with a separate conda-forge host compiler. Toolchain package resolution and compilation remain to be verified in the actual Colab runtime. Driver 580 and system CUDA 13 are not replaced.

## Previous-work inspection and new Drive account

The old `Desktop/Seshu/rind` notebooks demonstrate a Drive-cache design using Python 3.10/PyTorch 2.4.0 CUDA 12.1, but have no saved run output and use native-module placeholders. They only call the single-image API. Reuse the cache strategy, not the monkey-patched environment. Weights can be cached independently of the chosen CUDA runtime.

The user will use a different account from the connected Drive profile. Run `experiments/trellis/01_new_account_drive_cache.ipynb` in Colab signed into the new account before preparing inference. This caches official checkpoint revision `25e0d31ffbebe4b5a97464dd851910efc3002d96` with size/hash checks and no model loading. It does not transfer or certify the old Python environment, and auxiliary DINO cache remains pending. Detailed evidence and limitations: [legacy review](LEGACY_WORK_REVIEW.md).
