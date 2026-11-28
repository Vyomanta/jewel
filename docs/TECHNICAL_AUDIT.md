# Technical feasibility audit

Official-source review began 2026-11-17. Updated 2026-11-18 after actual Colab execution: the pinned TRELLIS pipeline completed single-image and four-image inference in both modes on a T4; GLBs were exported, reloaded and inspected. The multi-image results have major quality defects in this trial. No Gemini API call, full vision pipeline or validated CAD assembly has run. See [actual experiment evidence](TRELLIS_EXPERIMENT_RESULTS.md) for settings, measurements and limitations; older source-only findings below are historical.

| Area | Verified capability | Project limitation / next check |
| --- | --- | --- |
| Gemini | Official SDK accepts images; structured outputs support JSON Schema | Model availability and image-plus-schema call must be tested with this account |
| Segmentation | rembg/U2Net executed for background masks; manually annotated stone removal inspected; SAM 2 remains source-reviewed only | Automatic per-stone separation and preservation of prongs remain unproven |
| TRELLIS v1 | Runtime signature and real inference verified for single image and both four-image modes | Colab notebook execution, not an HTTP deployment; both multi-image outputs have geometry defects in this trial; no camera-extrinsic API in this pipeline |
| GPU | Colab T4, isolated CUDA 11.8/PyTorch 2.4 stack; compiled-kernel/attention/inference checks passed | Peak allocated memory up to 10.048 GiB for tested mesh-only settings; other formats, images and job concurrency remain untested |
| Procedural CAD | TypeScript mesh construction can preserve separately editable components | Seats, prongs, deformation and collision validation require implementation and tests |
| Three.js | Official loader/exporter handle glTF/GLB and physical materials | Optical fidelity, geometry quality, external-viewer export need independent checks |

## Gemini Vision

Use official `@google/genai` from server code with a configurable model. Google documents image inputs and structured JSON output. Validate with Zod and reject malformed, out-of-range or semantically inconsistent values; schema adherence does not establish correctness. Ask for source evidence and explicit uncertainty. A photograph does not establish alloy composition, metric dimensions, hidden geometry or calibrated confidence. Verify these separately. [Image understanding](https://ai.google.dev/gemini-api/docs/image-understanding), [structured outputs](https://ai.google.dev/gemini-api/docs/structured-output).

## Segmentation and detection

SAM 2's official implementation supports prompt-based image masks. It is not a jewelry instance classifier; seed prompts and inspect tiny stones, reflective metal, occlusions and fine prongs. Its documented baseline currently requires Python >=3.10 and PyTorch >=2.5.1; isolate it from TRELLIS's installer defaults. Grounding DINO provides text-conditioned detection candidates, not guaranteed per-diamond recall. rembg handles foreground/background, not metal-versus-diamond semantics. Gemini's segmentation documentation is an additional candidate; verify the actual selected model and mask representation before implementation. Use manually reviewed masks for the first experiment. [SAM 2](https://github.com/facebookresearch/sam2), [Grounding DINO](https://github.com/IDEA-Research/GroundingDINO), [rembg](https://github.com/danielgatis/rembg).

## TRELLIS v1 implementation

Official source inspected at repository HEAD `193e0502b5cb3eb5997ec457d5340e95d09b158e`. `TrellisImageTo3DPipeline.run_multi_image()` accepts a mode: `stochastic` cycles image conditioning across sampling steps; `multidiffusion` averages per-image predictions. Neither accepts camera calibration or guarantees geometric consistency. The documented multi-image method is tuning-free. Source supports mesh, Gaussian and radiance-field outputs. Existing alpha is used when nonopaque; otherwise background removal precedes cropping/resizing. Inspect thin structures after preprocessing. The installed worker must be probed independently. [Pinned implementation](https://github.com/microsoft/TRELLIS/blob/193e0502b5cb3eb5997ec457d5340e95d09b158e/trellis/pipelines/trellis_image_to_3d.py), [official example](https://github.com/microsoft/TRELLIS/blob/193e0502b5cb3eb5997ec457d5340e95d09b158e/example_multi_image.py).

## Remote GPU

Official baseline: Linux, NVIDIA GPU with at least 16 GB VRAM; verified upstream on A100/A6000, CUDA 11.8/12.2. Installer default: PyTorch 2.4.0/CUDA 11.8. Proposed starting allocation: 24 GB VRAM, 32 GB host RAM, 80 GB SSD, one job at a time. These allocations are engineering estimates; 24 GB is not a guarantee for every input. Benchmark actual latency, peak allocation, OOM behavior, and native extension installation before promising capacity. Rent or expose no endpoint until a host and budget are agreed. [Official prerequisites](https://github.com/microsoft/TRELLIS#-installation), [installer](https://github.com/microsoft/TRELLIS/blob/193e0502b5cb3eb5997ec457d5340e95d09b158e/setup.sh).

No `nvidia-smi` executable was found on PATH locally. This does not prove that the computer has no GPU. No remote host was supplied.

## TypeScript procedural CAD

Follow PRD §17: TypeScript procedural geometry, with parameters and blueprint retained separately from exported meshes. Start with a round-brilliant facet mesh, shank, seats and four/six prongs. Use indexed geometry and explicit local transforms. Combining scene groups does not perform boolean fusion or produce a watertight solid. Elastic deformation is project code requiring inspection and validation; no existing algorithm or shader was supplied or reused. CadQuery supports parametric construction and STEP export, but introduces an unnecessary Python/OpenCascade path for this prototype and is deferred. [Three.js geometry utilities](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/utils/BufferGeometryUtils.js), [CadQuery formats](https://cadquery.readthedocs.io/en/latest/importexport.html).

## Three.js assembly, optics and export

Use component IDs in named groups and `userData`, a single canonical frame, and independent visibility/selection. Official `GLTFLoader` handles GLB; `GLTFExporter` supports binary output and material extensions. Physical materials expose transmission and IOR, but do not establish accurate diamond sparkle or internal optical behavior. The inspected material documents an IOR range up to 2.333, so benchmark any diamond-specific shader separately rather than promising physical equivalence. Custom shader behavior may not survive generic GLB export; provide a portable material fallback and external-viewer check. [Loader](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/loaders/GLTFLoader.js), [exporter](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/exporters/GLTFExporter.js), [material](https://github.com/mrdoob/three.js/blob/dev/src/materials/MeshPhysicalMaterial.js).

## Feasibility decision

Proceed with the isolated experiment after foundation review. Do not claim a metal-only outcome simply because the inputs excluded stones. Use the PRD fallback if shank continuity, prongs or gallery remain unstable: best single-image visual reference plus procedural critical structures and authoritative gemstone placement. Target 0.5 mm placement only on a calibrated benchmark; 95% multi-stone recall remains a proposed target, not an observed result. Shared-proxy views ensure input consistency but also constrain reconstruction to proxy assumptions; compare against the original and measured reference to avoid circular validation.
