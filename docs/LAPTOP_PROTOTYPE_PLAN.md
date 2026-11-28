# Laptop-only prototype execution plan

Updated 2026-11-17 following the user's hardware constraint. This plan changes execution order; it does not change the saved PRD or claim its full acceptance criteria have been met. No paid GPU, remote host, cloud credit, or hosted inference availability is assumed.

## Current execution plan: laptop + Colab

The user clarified that Google Colab can supply remote GPU compute. Follow [COLAB_PLAN.md](COLAB_PLAN.md) and run the supplied preflight notebook first. The laptop-only path below is a fallback; the primary goal again includes the actual TRELLIS A/B/C experiment on an allocated, compatible Colab GPU. Colab capability and inference remain unverified until tested.

## Observed hardware

Windows reports a Dell Latitude 5400, Intel Core i5-8365U (4 cores / 8 threads), 15.82 GiB system RAM, and Intel UHD Graphics 620. About 5.76 GiB RAM and 56.54 GiB disk space were free at inspection; these are temporary readings. The graphics inventory contains no NVIDIA adapter. Windows AdapterRAM for integrated graphics is not a reliable dedicated-VRAM measurement and is not used to infer compatibility.

Recheck using `powershell -NoProfile -File scripts/utilities/check-laptop.ps1`. The script inventories hardware without downloading models, closing applications, or changing system settings.

TRELLIS v1's official implementation requires an NVIDIA GPU with at least 16 GB GPU memory and is tested on Linux. This machine does not meet that supported inference baseline. System RAM, shared Intel graphics memory, a larger pagefile, Docker, or WSL do not supply the missing NVIDIA hardware. CPU-only/offloading forks have not been verified and are outside the 14-day plan. [Official TRELLIS prerequisites](https://github.com/microsoft/TRELLIS#-installation).

## What can be proved on this laptop

First prove the geometry and data path: photograph -> manually reviewed blueprint -> procedural solitaire components -> browser viewer -> GLB. Keep the metal, gemstone, seats and prongs independently identified. Change the stone diameter or position through parameters and verify the output follows the latest blueprint revision.

This demonstrates structured placement, parametric customization, component separation and assembly. It does not demonstrate automatic image understanding, accurate unseen geometry, or neural metal reconstruction. The UI and reports must label procedural metal as procedural; never present it as TRELLIS output. A synthetic ring with supplied dimensions is a fixture, not a successful photo reconstruction.

Gemini is a hosted API, not a local model. The laptop can call it later if internet access and API access are available, but the first local milestone must work without credentials. Start with manual gemstone annotation and measurement rather than a large local segmentation/detection stack. Every estimated dimension and inferred position remains flagged.

## Where to start

1. Select one simple round-brilliant solitaire photograph with a visible shank and four or six prongs. Prefer front and side photographs of the same physical ring if available. Obtain one known physical measurement, ideally inner diameter or center-stone diameter. Preserve the original image unchanged. Without calibration, use a clearly labeled illustrative scale and do not report millimeter reconstruction accuracy.
2. Review one center stone and create its blueprint: stable ID, cut, dimensions, position/orientation, setting/prong count and evidence. Separate observed, estimated, inferred and manually corrected fields. Unknown fields stay unresolved until corrected.
3. Implement the smallest local geometry experiment: parameter-controlled shank, faceted round stone, seats and four/six prongs. Keep it independent of upload, Gemini, segmentation and TRELLIS services. Validate dimensions, finite geometry, band aperture and expected component counts.
4. Add a minimal Three.js page to inspect the assembly, hide/show components, change center-stone parameters and export GLB. Reopen the export in an independent viewer. Record actual memory/performance and export results.
5. Render front/side/top/rear metal-only views from this same proxy, with saved camera matrices and inferred-geometry labels. These prepare TRELLIS inputs but do not substitute for running TRELLIS.

The first implementation slice is steps 2-3: a runtime-valid blueprint driving a measured procedural solitaire. No full application is needed to start. A photo and calibration are still needed for a photo-based benchmark; until then, use only explicitly synthetic test parameters.

## Resource budget

Use one Node application process and one viewer tab. Retain the current workspace and dependencies. Avoid Docker/WSL GPU setup, local foundation models, full-resolution texture stacks, and simultaneous ML services. Keep original images intact; use bounded working copies, initially no larger than 1024 pixels on their longest edge. Start proxy renders at 512 pixels, moderate mesh tessellation, capped pixel ratio, and redraw only on camera/parameter changes. These are proposed limits, not measured performance guarantees.

Measure actual geometry counts and responsiveness before increasing quality. Dispose replaced Three.js geometries, textures and materials. Keep gemstones as independently identified meshes; use shared geometry where shapes are identical. Do not close user applications automatically. If available memory becomes tight, report it and reduce preview workloads first.

## Revised 14-day order

| Days | Local deliverable | Evidence required |
| --- | --- | --- |
| 1-2 | Reviewed solitaire blueprint, procedural geometry experiment, simple inspection/export | One generated assembly with distinct components; numeric geometry checks; no neural claims |
| 3-4 | Reference image handling, annotations and blueprint review; optional hosted Gemini adapter | Corrected stone identity, dimensions and explicit uncertainty; offline manual route remains usable |
| 5-6 | Shared proxy and four metal-only renders | Same geometry revision, explicit cameras and units |
| 7-8 | Local assembly integration and parameter changes | Stone/prong relationship and latest-revision export checked |
| 9-10 | Controlled multi-stone placement example | Individual IDs, expected count, missed/corrected stones recorded |
| 11-12 | Minimal workflow and repeatable measurements | Image-to-reviewed-blueprint-to-assembly path demonstrated |
| 13-14 | External GLB checks, known-dimension benchmark, limitations and demonstration | Recorded actual outputs and measured errors where calibrated |

Calendar dates depend on the agreed kickoff. This is a reduced local proof, not a promise to satisfy the full original TRELLIS-dependent acceptance criteria. Reassess scope at day 2 using actual results.

## TRELLIS feasibility gate

The original A/B/C experiment remains NOT RUN. Preserve its runner and comparison matrix. If suitable GPU access becomes available later, separately verify the deployed commit/checkpoint and both modes, run the prepared inputs, and compare outputs to the procedural baseline and original reference. A hosted single-image demo would establish only that demo's tested path; it cannot verify the required four-image modes or the adapter.

With strictly this laptop and no external GPU execution, the full neural-plus-parametric method cannot be experimentally proved. A successful local assembly is useful evidence for the parametric half and a practical foundation for the future neural experiment.
