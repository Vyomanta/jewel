# Architecture — foundation proposal

Updated: 2026-11-18. Source of requirements: [PRD v1.0](PRD.md). Status: foundation and requested image-lab slice implemented; complete CAD pipeline pending.

## Current execution: laptop application + interactive Colab worker

The laptop runs the Next.js image lab and Three.js proxy/viewer. Server-only Gemini analysis, bounded runtime schemas, local artifact storage and API routes are implemented in `apps/web/src/lib` and `apps/web/src/app/api`. Feature details and API boundaries are documented in [IMAGE_LAB.md](IMAGE_LAB.md). The `services/` directories remain logical future extraction boundaries; there are no three separately deployed services.

The new-account Colab T4 executes pinned TRELLIS v1 in an isolated Python 3.10 / torch 2.4.0 / CUDA 11.8 environment. Real single-image and both multi-image modes ran; results and quality limitations are in [TRELLIS_EXPERIMENT_RESULTS.md](TRELLIS_EXPERIMENT_RESULTS.md). The requested image-lab slice also completed a new masked-photo run and imported its actual result.

The default GPU boundary is an explicit request ZIP/result ZIP, using one single-test runner. Browser output-frame requests to laptop loopback remained blocked, so direct transfer is optional and unverified operational. No public tunnel or GPU web server is required. Preserve job/session/revision/lease/checksum identity across this boundary. The 16 GB laptop does not run TRELLIS locally.

The complete CAD assembly remains unimplemented. Current views come from a simple shared procedural ring proxy, and gemstone 3D positions stay unknown until calibrated or corrected. Previous setup plans describe historical steps, not the current implementation status.

## Product understanding and scope

Royal Brilliance separates visual metal reconstruction from dimension-controlled gemstones and settings. The versioned jewelry blueprint is authoritative for individual stone identity, placement, dimensions, orientation, evidence, and corrections. A TRELLIS mesh supplies visual metal detail; it does not supply a reliable CAD feature tree or calibrated dimensions.

The first vertical slice is a round-brilliant solitaire with a continuous shank, one separately editable stone, four or six prongs, consistent proxy views, interactive Three.js assembly, and GLB export. The second required demonstration is a controlled multi-stone ring. Ten cuts, dense pavé robustness, STEP/IGES, manufacturing certification, accounts, and training are excluded or deferred according to the PRD. STL remains conditional.

## Repository structure

```text
apps/web/                     Next.js + React; Route Handlers and browser UI
services/vision-service/       Gemini analysis; segmentation/detection adapters
services/reconstruction-service/ remote TRELLIS adapter and mesh processing
services/cad-service/          TypeScript procedural geometry and assembly
packages/blueprint-schema/     Zod source of truth; inferred TypeScript types
packages/shared-types/         shared type exports
packages/contracts/           artifact, job, worker, reconstruction contracts
packages/geometry-contracts/   coordinate and component conventions
experiments/trellis/           isolated A/B/C experiment, before full pipeline
tests/                        fixtures, geometry, integration, benchmarks
docs/                         requirements, audit, decisions, status, API, testing
scripts/                      future benchmark and dataset utilities
```

Directory README files establish boundaries; most modules are intentionally unimplemented. Vision and CAD are logical modules, not additional deployed microservices. The remote GPU worker has a separate Python/CUDA environment. No old project has been copied or altered.

```mermaid
flowchart LR
  UI[Next.js UI] --> API[Route Handlers]
  API --> Store[Session and artifact store]
  API --> Vision[Gemini and segmentation]
  Vision --> BP[Validated versioned blueprint]
  BP --> Proxy[TypeScript metal proxy]
  Proxy --> Views[Front side top rear renders]
  Views --> GPU[Remote TRELLIS v1]
  GPU --> Raw[Immutable raw metal mesh]
  Raw --> Normalize[Explicit frame and scale transform]
  BP --> CAD[Gemstone seats and prongs]
  Normalize --> Assembly[Assembly and validation]
  CAD --> Assembly
  Assembly --> Viewer[Three.js viewer and GLB]
```

## Data and coordinate ownership

Preserve originals and raw model outputs as immutable artifacts. Store derived masks, source-view camera matrices, raw-to-normalized mesh transforms, blueprint revisions, assembly revisions, and validation reports separately. Cache keys include content hashes, blueprint revision, implementation/checkpoint revisions, seed, preprocessing, and sampler settings. Corrections invalidate dependent stages. Export reads the latest confirmed assembly revision.

Canonical geometry is right-handed and uses millimeters. Origin: ring-hole center. X: left/right; Y: ring-hole axis; Z: toward the center stone, with axis signs fixed so X cross Y = Z. Front camera is on +Y looking toward the origin with +Z up; rear on -Y; side on +X; top on +Z with +Y up. Store camera matrices rather than relying solely on names. Convert millimeters to meters once at the glTF boundary (0.001) and record the transform.

Image pixels, normalized image coordinates, proxy coordinates, TRELLIS model coordinates, and component-local CAD coordinates are separate frames. Every conversion needs an explicit transform, provenance, and a calibrated scale where applicable. Screen coordinates alone cannot determine 3D depth. An inferred position can remain null and require review; never silently discard its gemstone ID.

## Runtime and API boundaries

Next.js Route Handlers own sessions, validated uploads, provider credentials, job tracking, and artifacts. Gemini is server-only and selected through `GEMINI_MODEL`. Pluggable segmentation preserves metal around stones and exposes corrections. TypeScript CAD consumes validated blueprint data. Three.js owns rendering, proxy camera views, and GLB transport; independent geometry checks gate STL.

Remote worker discovery must report the actual code commit, checkpoint revision, `run_multi_image` signature, supported modes, and GPU. Queue one GPU job initially, enforce a configurable timeout, persist status, and propagate failure; never return a previous mesh as a new successful reconstruction. Detailed public and private contracts: [API specification](API_SPECIFICATION.md).

## Dependencies

Installed foundation: TypeScript, Zod, Vitest, Node type definitions; exact resolved versions in `package-lock.json`. Planned application: Next.js, React, React DOM, Three.js and matching type definitions, official `@google/genai`, and a server image decoder such as Sharp. Install and pin these only as their independently testable features begin.

Remote inference: Python, CUDA-compatible PyTorch/torchvision, Pillow, rembg, and the native/sparse/rasterization dependencies selected by the pinned official TRELLIS installer. Do not infer a working combination from package names alone. Optional SAM 2/detection environments stay isolated. CadQuery/OpenCascade are future work, not prototype dependencies.

## First two days

Day 1: review this foundation; confirm kickoff date; validate schema and coordinates; select a measured solitaire benchmark; preserve original and annotations; provision a Linux GPU; pin TRELLIS and checkpoint; probe installed capabilities. Prepare manually reviewed metal-only input and one shared metal proxy with front/side/top/rear renders. No full vision pipeline is needed for the experiment.

Day 2: run A original, B metal-only, C four proxy views in both supported modes. Inspect processed inputs and geometry, repeat selected seeds, record errors, time and VRAM. At least one inspected metal-only result is the PRD acceptance gate. Decide multi-image versus controlled fallback before committing the remaining schedule. If infrastructure or images remain unavailable, record the gate as blocked, not passed.

Kickoff date has not been agreed, so calendar due dates are not asserted. Reserve days 3–14 for the PRD phases, with solitaire first and a controlled multi-stone demonstration retained as required scope.
