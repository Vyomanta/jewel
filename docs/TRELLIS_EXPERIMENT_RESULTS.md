# First Colab TRELLIS experiment

Executed and inspected by Codex through the official Colab MCP on 2026-11-18. All four cases completed on the allocated Tesla T4 and exported GLBs which reloaded successfully. The four-view outputs have major geometry defects in this trial. The full vision-to-CAD method remains unproven until independent gemstone/settings assembly and calibrated evaluation are demonstrated.

## Inputs and controls

The original is the old project's 480×480 round-stone bezel-solitaire photograph, SHA-256 `a2dce673264ecfd7038a4b712ae84fa7694248cc530e5fe6ce5213e4aec0e0bd`. It has no measured dimensions and contains no prongs. Original bytes were preserved.

A uses that photograph. B uses U2Net background segmentation plus an explicitly recorded manual elliptical stone-removal annotation, inspected and corrected through v3 to remove visible stone-edge remnants while retaining the outer bezel. Removed pixels become transparent; no hidden metal is recovered and no inpainting is performed. This is agent-reviewed annotation, not automatic gemstone segmentation or human-reviewed ground truth.

C uses front, side, top and rear orthographic renders of one shared metal proxy. The shank and annular bezel use assumed dimensions: 18 mm inner diameter, 2 mm radial band thickness, 4–7 mm band width and 6.8 mm outer bezel diameter. All dimensions and hidden geometry are inferred. The geometry is approximate and contains intersecting components rather than a validated CAD union. Camera matrices, geometry hash and view order are recorded. No independent image-generation model created the views.

The controls do not isolate view count alone: C also introduces a manually constructed shape prior, orthographic cameras and different image appearance. Improvements or failures cannot be attributed solely to multi-image conditioning.

## Verified implementation

- Official TRELLIS source: `193e0502b5cb3eb5997ec457d5340e95d09b158e`; FlexiCubes: `815e075a2a400d06c48d94c347674344ed6ae5c5`.
- Official `microsoft/TRELLIS-image-large` checkpoint: `25e0d31ffbebe4b5a97464dd851910efc3002d96`. All 19 staged files were SHA-256 checked against the saved cache manifest before loading.
- Python 3.10.22, torch 2.4.0+cu118, torchvision 0.19.0+cu118, xFormers 0.0.27.post2+cu118, spconv-cu118 2.3.8 and real NVIDIA Kaolin 0.17.0. Full resolved versions are preserved in the result directory.
- Separate CUDA 11.8.89/GCC 11 toolchain; a compiled sm_75 kernel and FP16 attention probe executed successfully. Driver/system CUDA were preserved.
- Runtime import and signature inspection confirmed `run_multi_image()` with `stochastic` and `multidiffusion`; both subsequently completed real four-image inference.
- Seed 42; batch one; mesh-only decode; 12 steps per sampler, CFG 7.5/3. Official preprocessing was applied once per input and its actual images saved. No training, source substitutions or fake native modules.

The upstream conditioning loader uses a cached DINOv2 main-branch source rather than a pinned commit. Hashes of 157 Python source files and one conditioning checkpoint were captured. This records the observed contents but leaves a reproducibility limitation for a fresh uncached install. Do not describe the entire upstream dependency chain as commit-pinned.

## Actual results

Timing covers inference, excluding model loading, preprocessing and export. Memory is peak PyTorch allocated memory, not total device usage. One seed and one image set do not establish a generally superior mode.

| Case | Seconds | Peak allocated GiB | Faces | Components | Watertight |
| --- | ---: | ---: | ---: | ---: | --- |
| A original / single | 16.119 | 9.984 | 386,008 | 2 | Yes |
| B metal-only / single | 13.444 | 9.960 | 370,048 | 1 | Yes |
| C four views / stochastic | 15.538 | 10.048 | 495,636 | 1 | No |
| C four views / multidiffusion | 34.895 | 9.670 | 218,644 | 4 | Yes |

Every exported mesh had finite vertices, valid face indices and a successful preview render. Watertightness alone does not establish correct topology or usable metal. B's Euler characteristic is −4, and C/multidiffusion contains multiple substantial detached pieces. Self-intersection, physical scale, wall thickness, settings and manufacturing validity were not validated.

Agent visual observations from the unmodified exported meshes:

- A: recognizable band and open ring aperture; rough fused gemstone/mount appearance. The two connected components require investigation.
- B: recognizable band and open aperture; a smoother peg-like mounting remains. The visible stone removal did not recover an accurate empty bezel or seat. This remains only a candidate visual reference for CAD correction.
- C/stochastic: the main aperture is largely filled by a plate, with duplicated/block-like mounting features and open mesh boundaries. It fails the recognizable open-ring requirement for this trial.
- C/multidiffusion: the main aperture is open, but the mounting is fragmented into plate-like pieces. It fails the intact-mount requirement for this trial.

The earlier standalone seed-42 smoke run generated 193,010 vertices, whereas matrix A generated 193,004. Their saved preprocessed input PNG hashes are identical. Seed and input identity did not yield bitwise-identical output; no exact determinism guarantee is made. The preliminary smoke run's model load took 77.87 seconds and inference took 16.54 seconds, separately timed.

## Decision for the next phase

The laptop plus Colab T4 can run the required v1 APIs for these mesh-only settings. Proceed with a controlled, dimensioned solitaire CAD assembly proof after review: preserve the blueprint's stone identity, place a separate round gemstone, and construct/validate the seat and mounting. B can supply an optional neural visual reference; the procedural shank/mount fallback remains available. Do not make four-view reconstruction the default based on this result. Repeat with improved proxy inputs, several seeds and a pronged solitaire before a mode-quality decision.

The 0.5 mm placement target, multi-stone recall, prong preservation, automatic segmentation and full upload-to-export workflow have not been tested. No STL or manufacturing-ready claim is made.

## Evidence and artifacts

Machine-readable reports: `experiments/trellis/results/solitaire-bezel-seed-42/`. Original outputs remain unchanged; review conclusions are separate from the runtime's `generated_unreviewed` labels.

Drive project: `RoyalBrilliance_VisionToCAD/experiments/solitaire_bezel/`. The matrix is under `comparison-seed-42`, inputs under `comparison-inputs-v3`, and the downloaded/persistent result bundle is `jewel-trellis-comparison-seed-42.zip` (14,770,313 bytes). Local extracted binaries and previews are under ignored `artifacts/trellis-comparison-seed-42/`. ZIP integrity passed; 74 files were extracted. The original smoke-run bundle and setup notebook are also preserved.

Validation: nine existing offline Python tests passed after the comparison-runner changes; Python scripts compile; the saved environment notebook parses; staged shell scripts pass `bash -n`. Actual GPU execution and exported-mesh checks above provide the model evidence. Offline tests alone do not establish model quality.

Official implementation: [TRELLIS pipeline at the tested commit](https://github.com/microsoft/TRELLIS/blob/193e0502b5cb3eb5997ec457d5340e95d09b158e/trellis/pipelines/trellis_image_to_3d.py). Its multi-image API takes image conditions and no calibrated camera extrinsics. Treat it as multi-image conditioning, not a calibrated multi-view geometry solver.
