# Official references

Actual execution evidence added 2026-11-18: [T4 A/B/C results and limitations](TRELLIS_EXPERIMENT_RESULTS.md), with raw reports under `experiments/trellis/results/solitaire-bezel-seed-42`. These provide measured project behavior; official-source references alone do not establish jewelry quality.

Checked 2026-11-17. Links to moving branches describe the inspected official implementation, not an immutable installed dependency. Pin deployed revisions before inference.

| Source | Evidence used | Verification boundary |
| --- | --- | --- |
| [Gemini image understanding](https://ai.google.dev/gemini-api/docs/image-understanding) | Image input and segmentation documentation | No account-level model test |
| [Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output) | JSON Schema and SDK integration | No provider call |
| [TRELLIS repository](https://github.com/microsoft/TRELLIS) | Installation, GPU prerequisites, multi-image limitations | Official source only |
| [Pinned TRELLIS pipeline](https://github.com/microsoft/TRELLIS/blob/193e0502b5cb3eb5997ec457d5340e95d09b158e/trellis/pipelines/trellis_image_to_3d.py) | run_multi_image, modes, preprocessing, formats | Installed deployment unknown |
| [Pinned example](https://github.com/microsoft/TRELLIS/blob/193e0502b5cb3eb5997ec457d5340e95d09b158e/example_multi_image.py) | Multi-image API invocation | No experiment run |
| [Pinned installer](https://github.com/microsoft/TRELLIS/blob/193e0502b5cb3eb5997ec457d5340e95d09b158e/setup.sh) | CUDA/PyTorch and native dependency setup | No installation attempted |
| [SAM 2](https://github.com/facebookresearch/sam2) | Prompted masks and environment requirements | No jewelry benchmark |
| [Grounding DINO](https://github.com/IDEA-Research/GroundingDINO) | Open-set detector candidate | No detection benchmark |
| [rembg](https://github.com/danielgatis/rembg) | Background-removal option | No material-instance guarantee |
| [Three.js loader](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/loaders/GLTFLoader.js) | glTF/GLB input | No browser test |
| [Three.js exporter](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/exporters/GLTFExporter.js) | Binary glTF output | No generated export tested |
| [Physical material](https://github.com/mrdoob/three.js/blob/dev/src/materials/MeshPhysicalMaterial.js) | Transmission and IOR limitations | No diamond-optics guarantee |
| [Geometry utilities](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/utils/BufferGeometryUtils.js) | Mesh processing building blocks | No solid-modeling guarantee |
| [CadQuery export](https://cadquery.readthedocs.io/en/latest/importexport.html) | Future parametric/STEP alternative | Deferred outside prototype |

Product requirements are the user-supplied [PRD](PRD.md), saved from this conversation. No earlier project or unrelated memory was used.
