# TRELLIS v1 comparison

Status (2026-11-18): the official pinned pipeline completed the A/B/C matrix on the live Colab T4, including real four-image calls in both modes. All GLBs reloaded. Visual and topology checks found defects in both multi-image outputs. See [actual results](../../docs/TRELLIS_EXPERIMENT_RESULTS.md); this is one seed and an inferred proxy, not proof of calibrated jewelry reconstruction.

The official implementation at commit `193e0502b5cb3eb5997ec457d5340e95d09b158e` contains `run_multi_image()` and both requested modes. This is upstream evidence, not verification of a deployed service. Execute this harness inside the actual deployed environment to capture its source path, commit, signature, GPU, and mode outcomes. An HTTP-only deployment needs a capability endpoint and adapter before this runner can evaluate it.

## Input controls

Use the same solitaire ring throughout. A is the original photograph; B is a reviewed metal-only derivative of A; C is four reviewed metal-only views. B remains a derivative of A; C comes from the common proxy, so it also tests proxy assumptions. Preserve thin prongs and the band aperture. A mask removes visible pixels; it cannot recover metal hidden by the stone. Record any inpainting as a separate intervention. Do not silently invent missing geometry.

For condition C, render front, side, top and rear from one shared metal-only proxy, as required by the PRD. Record the proxy revision and label inferred hidden geometry. Do not generate the four views independently. Additional real photographs can inform the proxy and future separate comparisons. Use consistent padding, resolution, lighting, and alpha conventions. The runner uses upstream preprocessing for all conditions; inspect its processed inputs separately before accepting a result.

## Run

On a Linux NVIDIA worker, prepare the official TRELLIS environment in a separate checkout using its documented installer. Pin the checkout and the Hugging Face checkpoint snapshot; record installer options, submodule revisions, `pip freeze`, driver version, and attention backend beside the report. Do not train anything.

Copy `manifest.example.json` outside tracked experiment data, replace paths/revision and record the proxy revision, and set review flags only after actual inspection. Paths are relative to the manifest. Check inputs without importing any ML dependencies:

```bash
python experiments/trellis/run.py --manifest /data/ring/manifest.json --output artifacts/input-check
```

Run in the deployed Python environment, with a new output directory:

```bash
python experiments/trellis/run.py --manifest /data/ring/manifest.json --output artifacts/seed-42 --trellis-root /opt/TRELLIS --execute
```

The matrix is A/single, B/single, C/stochastic, C/multidiffusion. A/B use the single-image API, where the multi-image mode does not apply. Both C modes are explicitly invoked if the deployed API accepts a mode. Rejected modes are recorded as failures; the runner aborts on error because upstream sampler patching may leave state altered after exceptions. Remaining cases stay not run. Use a fresh process for retries.

The seed and 12-step sampler settings are held constant. Record warm-up separately from timed repeats; repeat seeds 42, 43, 44 before making a quality decision. Equal seeds do not guarantee equal latent trajectories across modes or GPUs. Mesh-only decoding avoids conflating texture quality with geometry. OBJ coordinates are uncalibrated model units.

## Review and decision gate

Render all outputs from identical cameras and lighting. Review band aperture, continuity, prong count and separation, setting silhouette, unwanted stone remnants, connected components, nonmanifold edges, and watertightness. Log latency, peak allocated VRAM (not total GPU usage), OOMs, artifact paths, and reviewer observations. Dimension error requires known measurements; do not report millimeter accuracy from an unscaled photograph.

Select a mode only if it preserves the solitaire structure consistently across repeats and fits the available T4 allocation. The PRD's quality targets require calibrated reference geometry; the current photo alone cannot establish those measurements. If TRELLIS loses the band hole or prongs, proceed with a measured parametric solitaire template and retain the mesh as a visual reference. Document the fallback and retain the comparison evidence.

## Current Colab setup

The companion shell scripts create an isolated Python environment and CUDA toolchain, probe real attention/kernel execution, and pin the official source. `colab_t4_mesh_dependencies.sh` installs actual mesh-path dependencies, including NVIDIA's matching torch 2.4.0/CUDA 11.8 Kaolin wheel, and checks the runtime pipeline API. It deliberately does not inject substitute native modules. The first trial uses `single_image_smoke.py` via `colab_t4_single_trial.sh`, exports an uncalibrated mesh and GLB, reloads the GLB, and records errors or generation measurements. Generated geometry still requires visual review.

The initial reference is a bezel solitaire, so this trial cannot establish prong preservation. It tests installation, capacity and basic ring reconstruction before the controlled A/B/C matrix. Setup logs and reports are preserved under the mounted project's `colab_setup/2026-11-18`; inference artifacts go under `experiments/solitaire_bezel`. Source and dependency import success do not count as a passed inference experiment.

| Condition | Current status | Quality/latency/VRAM |
| --- | --- | --- |
| A original / single | Generated, reviewed | 16.119 s; 9.984 GiB allocated; fused stone/mount, 2 components |
| B metal-only / single | Generated, reviewed | 13.444 s; 9.960 GiB allocated; one watertight component, inaccurate mount |
| C four views / stochastic | Generated, reviewed; quality failed | 15.538 s; 10.048 GiB allocated; aperture largely filled, not watertight |
| C four views / multidiffusion | Generated, reviewed; quality failed | 34.895 s; 9.670 GiB allocated; fragmented mount, 4 components |
