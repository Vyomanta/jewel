# Actual Colab Pro workflow tests — 2026-11-19

The user's freshly prepared notebook connected through Google's official Colab MCP transport. Three real T4 jobs transferred input and returned newly generated GLBs automatically through the website, without manual job/result ZIPs. The automatic workflow is verified for these jobs; accurate jewelry reconstruction is not established.

## Actual results

| Input | TRELLIS inference | Claim to local completion | Faces | Metal components | Watertight |
| --- | ---: | ---: | ---: | ---: | --- |
| Preserved solitaire, reviewed metal-only photo | 15.762 s | 217.036 s | 349,244 | 2 | Yes |
| Newly uploaded four-stone ring, corrected metal-only photo | 15.402 s | 152.503 s | 384,396 | 1 | Yes |
| Same new study, four proxy views, multidiffusion | 33.852 s | 150.699 s | 174,988 | 8 | Yes |

Inference excludes weight staging, model loading, preprocessing, export and notebook transfers. Claim-to-completion includes those operations. Model loading took 75.802, 54.282 and 57.089 seconds respectively. All cases used the existing pinned TRELLIS v1 source/checkpoint, mesh-only settings, seed 42 and 12 sampler steps. Maximum peak allocated PyTorch memory was 9.992 GiB; that is not total GPU usage. Input and returned-model hashes were independently matched locally. Machine-readable reports: `experiments/trellis/results/colab-pro-2026-11-19/`.

## New upload and gemstone evidence

The original four-stone photograph was uploaded through the actual browser. A fresh Gemini study detected the cushion center, two pear shoulder stones and the round inner-band accent. All four are visible in this photograph. Some returned contours were misplaced despite high confidence scores. After comparing the original, the agent restored the preserved visible-contour annotations for the identical photograph through the revision-checked correction endpoint. The review records identify **agent**, not human, review. Original provider output and previous study/view files remain archived.

Four new proxy renders were generated after correction. They contain the center and two shoulder allowances; the proxy explicitly omits the inner-band accent. This omission is a limitation of the four-view test, not a detected-stone deletion.

## Visual inspection and separate assembly

The fresh solitaire retains an open ring aperture, but its mounting is inaccurate and has a detached component. The photo-based four-stone output is a recognizable continuous ring with distorted, fused-looking mounting detail. The four-view multidiffusion output has displaced mounting frames and disconnected small pieces: eight components despite reported watertightness. It fails the intact-setting requirement. These observations do not establish a generally superior inference mode from one seed.

The photo-based output was oriented manually and assembled with four separate idealized gemstones. The center and inner accent were colored yellow to approximate the source. The initially omitted accent was explicitly enabled and manually placed. Per-stone position, scale, rotation and color remain editable and are saved for that exact job. Unknown source-blueprint 3D positions remain unknown; the assembly uses normalized mesh coordinates rather than measured millimeters.

Both fresh solitaire and four-stone assembly GLBs were exported through the real browser. Their binary headers and lengths parsed, and separate named gemstone nodes, IDs, manual-placement metadata and transmission materials were verified. The four-stone file contains G001–G004 exactly once. The raw returned TRELLIS GLBs remain untouched. All four placements survived reopening the specific saved job.

Local outputs:

- Four-stone assembly: `artifacts/colab-relay/41cf1081-7b4e-4f39-873c-66aba1ad9ca2/assembled-four-stone.glb`.
- Fresh solitaire assembly: `artifacts/colab-relay/bccaed11-3607-451e-b011-740fe261aab5/assembled-solitaire.glb`.
- Browser evidence: `artifacts/web-lab-verification/pro-multi-stone-assembly.jpg`, `pro-solitaire-assembly.jpg`, `pro-four-view-metal.jpg`.

## Current conclusion

The manual transfer bottleneck is removed for the tested workflow. The photo-based mesh plus independent editable gemstones is a working visual prototype. The generated mounting is not a faithful setting, and the four-view case still fragments. Further work needs actual mesh/stone registration, better metal preservation and controlled settings, with measured reference geometry before accuracy claims. Functional seats/prongs, collision checks, dense pavé fidelity, calibrated scale and manufacturing acceptance remain unverified.

The relay is currently scoped to the new four-stone study for explicit comparisons. It stops after 30 minutes without a requested test. Its connection link belongs to the running local relay; restarting it creates a new link. No GPU idle keepalive or public development-server tunnel is used.

Local checks after the changes: strict TypeScript and all 33 tests passed; three notebook-transfer tests passed; production build passed without reported warnings. Existing Python experiment checks had previously passed and were not repeated for unrelated frontend changes.
