# Technical decisions

## TD-015 — Initial Colab experiment and next proof (2026-11-18)

Actual four-case inference completed on the T4 with genuine upstream dependencies. Both multi-image modes execute, but this one-seed inferred-proxy trial produced a largely filled ring aperture in stochastic mode and a fragmented mount in multidiffusion. Keep multi-image reconstruction experimental. After review, prioritize a measured solitaire assembly using independent gemstone/settings CAD and a procedural metal fallback; retain B as an optional neural visual reference. B's watertightness does not certify its topology or mounting. Do not select a universally superior mode, claim 0.5 mm accuracy, or infer prong preservation from this bezel-only test. Evidence: [experiment results](TRELLIS_EXPERIMENT_RESULTS.md).

Date: 2026-11-17. Foundation decisions are reviewable and may be revised before the next phase.

| ID | Decision | Reason / consequence |
| --- | --- | --- |
| TD-001 | One Next.js application, logical vision/CAD modules, remote GPU worker | PRD stack; avoids unnecessary microservices in 14 days |
| TD-002 | Versioned Zod blueprint is the source of truth | Validate AI JSON; keep individual gemstone identity and evidence |
| TD-003 | Right-handed millimeter frame and recorded transforms | Never mix pixel, model, proxy and CAD coordinates |
| TD-004 | Unknown dimensions/placements may remain null | Preserve detected stones and request correction instead of inventing certainty |
| TD-005 | Render synthetic views from one shared proxy | PRD forbids independently hallucinated views; mark inferred hidden structure |
| TD-006 | Benchmark TRELLIS before full vision implementation | Official API existence does not establish jewelry feasibility |
| TD-007 | Keep SAM 2 and TRELLIS environments separate if both are used | Different official PyTorch baselines; avoid silent upgrades |
| TD-008 | TypeScript procedural CAD; GLB primary, validated STL conditional | PRD excludes STEP/IGES and manufacturing certification from prototype |
| TD-009 | Preserve original artifacts and revisioned derived outputs | Traceability, reproducible benchmarking, fresh exports |
| TD-010 | No training or wholesale old-project copying | Scope and explicit user constraints; inspect licenses before any selective reuse |
| TD-011 | Vitest and strict TypeScript locally; separate GPU integration checks | Offline tests cannot certify model quality or export validity |
| TD-012 | No fixed Gemini model name yet | Account/model capability smoke test required; server-side configuration |

Prior to receiving the PRD, a separate API and Python CAD worker were considered. The final foundation follows the supplied PRD: Next.js Route Handlers and TypeScript procedural geometry. Neither alternative was implemented.

Open items: kickoff date; remote host and cost budget; pinned checkpoint snapshot; Gemini model available to the account; measured benchmark images; segmentation selection; old algorithm/shader locations and licenses; benchmark-approved latency and geometry thresholds. These block dependent work, not offline foundation checks.

## TD-013 — Laptop-only execution order (2026-11-17)

User constraint: use the available 16 GB RAM laptop for the prototype. Observed Intel UHD 620 integrated graphics does not meet the official NVIDIA GPU prerequisite for TRELLIS v1. Begin with the manual/reviewed blueprint and TypeScript procedural solitaire path; keep component identities and GLB validation. Prepare common-proxy renders locally. Do not download the TRELLIS stack, assume a free hosted GPU, or substitute procedural output for neural output. The complete TRELLIS-based hypothesis remains unverified while GPU inference is unavailable. Detailed stages and evidence gates: [laptop plan](LAPTOP_PROTOTYPE_PLAN.md).

## TD-014 — Laptop + Colab (2026-11-17)

The user clarified cloud notebook compute is allowed. Supersedes TD-013's strictly laptop-only order: use Colab interactively for TRELLIS experiments and the laptop for app/CAD/viewer work. Begin with an actual runtime probe; GPU allocation, installer compatibility and successful inference are not assumed. Use manual artifact transfer for the initial proof rather than treating free Colab as a persistent inference server. See [Colab plan](COLAB_PLAN.md).

## Image-lab slice (2026-11-18)

Use Next.js Route Handlers for the prototype's vision, storage and job orchestration instead of deploying additional services. Preserve shared runtime-validated blueprint contracts. Keep provider keys in ignored server-only environment configuration. The initial diagram layer uses Gemini evidence/contours plus local SVG processing; SAM/DINO inference remains unimplemented. Four views render the same browser Three.js proxy and remain explicitly inferred. Never invent calibrated physical measurements from an unscaled photo.

Use explicit ZIP transfer to/from a one-test Colab runner as the default. Chrome denied Colab output-frame access to loopback even after the user's network permission; do not force the blocked bridge. Match source/checkpoint, input checksum, session, analysis revision and job lease before accepting a result. Preserve original GPU geometry. Styled GLB exports include material parameters and directional lights; environment/exposure settings travel separately as a JSON preset. The lit preview is presentation, not geometry repair.
