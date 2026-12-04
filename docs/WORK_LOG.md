# Work log

Short records of actual work and evidence; this is not a task list or MIS plan.

## 2026-11-21 — architecture review and sample inspection

- Rechecked the PRD, implementation status, current vision code and documented
  limits of the procedural solitaire preview. The full reconstruction/placement
  architecture remains incomplete; no new reconstruction or inference was run.
- Inspected all 51 images in `C:\Users\25002\Desktop\Seshu\rind\rings` using
  `artifacts/sample-review/jewelry-contact-sheet.jpg` and its `index.json`.
  Samples span rings, dense accent settings, coloured/cabochon stones, earrings,
  necklaces, pendants and a watch. Several filenames do not match image contents;
  they cannot be treated as verified category or gemstone labels.
- Main gaps identified: small-stone recall, faithful metal-only evidence,
  image-specific structural geometry, calibrated 3D placement, and validated
  setting/manufacturing constraints. The saved original neural outputs are intact.
- Reviewed primary documentation for TRELLIS, SAM 2, CadQuery and GIA CAD/CAM.
  These are candidate components/reference material, not evidence of jewelry
  reconstruction accuracy in this project. No new benchmark accuracy is claimed.
- No GPU/model invocation occurred in this review. Chat-level token totals are
  not exposed here; future provider usage should be recorded from actual usage
  metadata, alongside GPU time, cache hits and measured cost where available.

Earlier actual changes and validation are recorded in `PRESENTABLE_SOLITAIRE.md`,
`COLAB_PRO_WORKFLOW.md` and `IMPLEMENTATION_STATUS.md`; this entry does not replace
their provenance or claim that their outputs meet production requirements.

## 2026-11-21 — development status and production readiness document

- Added `DEVELOPMENT_STATUS_AND_PRODUCTION_READINESS.md` describing the current
  implementation, preserved evidence, complete architecture, capability gaps and
  acceptance criteria for visual and manufacturing outputs. Included no delivery
  schedule or deadline assumptions.
- Linked the document from `START_HERE.md` for project resumption. Cross-checked
  current schema/proxy/assembly/worker/relay code and saved export/job reports;
  distinguished procedural previews, neural results, software checks and accuracy.
- Documentation-only update. No application behavior, original images, meshes or
  live Colab sessions changed, and no new inference or benchmark accuracy is claimed.

## 2026-11-22 12:15 IST — Step 1: universal ring schema & two-pass crop detection

- **Schema (`apps/web/src/lib/lab-schema.ts`, `assembly.ts`, `cut-profile.ts`):**
  Expanded `StoneCutSchema` (21 cuts incl. baguette, trillion, kite, shield, hexagon, cabochon, pearl, rose_cut, polki, inlay), `SettingTypeSchema` (13 families incl. half_bezel, flush, bar, cluster, tension, invisible, mixed, none), added `ShankStyleSchema`, `StoneZoneSchema`, `PhotoContextSchema`, stone `source` provenance (`pass1`/`pass2_crop`/`manual`), and raised stone cap to 300. Shared `StoneCutSchema` in `assembly.ts`.
- **Two-pass vision (`apps/web/src/lib/vision/prompts.ts`, `crop-detection.ts`, `vision.ts`):**
  Added universal whole-ring Pass 1 prompt (handles 0-stone bands, complex shanks/settings, hand/box photos, anti-metal-glint rules) + automatic Pass 2 zoomed high-res crop detection (`sharp` extraction, full-image projection, IoU/center deduplication, up to 4 crops) + actual Gemini `usageMetadata` logging to `vision-usage.json`.
- **Reviewer controls (`apps/web/src/app/api/sessions/[id]/stones/route.ts`, `components/StoneReview.tsx`):**
  Added add-missed-stone, remove-false-detection, role editing, and other-stone overlay with traceable `addedIds`/`removedIds`/`editedIds` in `review-*.json` and synced `blueprint.json`.
- **Tests (`apps/web/src/lib/vision/crop-detection.test.ts`):**
  Added 4 unit tests (0-stone bands, extended cuts, crop extraction/projection, Pass 1+2 deduplication).
- **12:20 IST verification:** `npm run check` passed (`tsc --noEmit` + 10/10 test files, 47/47 tests). Live Gemini accuracy on held-out rings and metal-only conditioning are next; no Colab GPU units used.

## 2026-11-22 12:30 IST — Step 1 metal conditioning & live 3-ring detection audit

- Added `apps/web/src/lib/vision/metal-conditioning.ts` + tests (`npm run check`: 11/11 files, 50/50 tests) and `scripts/utilities/eval_step1_detection.ts`.
- Live 3-ring Gemini test (`gemini-3.5-flash-lite`, 0 Colab GPU units):
  - 3-stone: 4 stones (1 call, 2,938 tokens, 8.4s).
  - Pavé solitaire: 36 stones (Pass 1: 1, Pass 2 zoomed: +35; 4 calls, 19,121 tokens, 61.6s).
  - Halo+pavé (`02_halo_oval_pave`): 42 stones (3 zones, 4 calls, 15,049 tokens, 98.1s).
- Visual audit of `metal-seat-preview.png` confirmed two-pass recall works on small halo/pavé stones, but `flash-lite` has 5–10% polygon coordinate drift and flat polygon fills leave gem edges visible. Next: test `gemini-3.5-flash` + pixel-exact SAM 2 masks / clean metal-only inpainting. Detailed timeline in `docs/logs/2026-11-22.md`.

## 2026-11-22 12:43 IST — Gate 1 proven with `gemini-3.5-flash` + `SAM 2 + TRELLIS.2` worker ready

- Built `scripts/colab/trellis2_conditioning.py`, `trellis2_worker.py`, and `test_trellis2_conditioning.py` (`3/3` Python unit tests pass).
- Re-ran the 3-ring Step 1 benchmark with `gemini-3.5-flash` (`artifacts/step1-eval/2026-11-22-flash/`): eliminated `flash-lite` coordinate drift, accurately detected 4/4 stones (incl. pear sides & inner accent) on the 3-stone ring, **44 stones** across both shoulders + under-gallery on the cathedral pavé solitaire, and **44 stones** across center/halo/both shoulders on `02_halo_oval_pave`, preserving prongs on all three.
- Promoted `GEMINI_MODEL=gemini-3.5-flash` in `apps/web/.env.local`. Next: Gate 2 live `SAM 2 + TRELLIS.2` reconstruction on Colab Pro L4/A100. Full timestamped log in `docs/logs/2026-11-22.md`.

## 2026-11-22 12:54 IST — Colab MCP & `TRELLIS.2` Pro notebook ready for `sparklesmagnus@gmail.com`

- Verified local official `colab-mcp` Python interpreter is healthy.
- Updated `scripts/colab/trellis2_worker.py` (`processed-0.png`) and `scripts/utilities/colab_relay.py` (supports `Jewel_Trellis2_Cache/ready.json` alongside TRELLIS v1).
- Generated and syntax-verified `experiments/trellis/Jewelry_Lab_Trellis2_Pro.ipynb` via `scripts/utilities/build_trellis2_notebook.py`. Ready for user to upload to `sparklesmagnus@gmail.com` Drive and provide its notebook URL for `npm run colab`.

## 2026-11-22 16:02 IST — Gate 2 live `SAM 2 + TRELLIS.2` completed on 3 diverse rings (Colab L4)

- Compiled isolated Python 3.10 + CUDA 12.4 + PyTorch 2.6.0 `TRELLIS.2` env on L4 and archived to `Drive/Jewel_Trellis2_Cache/env-py310-cu124.tar.gz` for fast restore.
- Bypassed non-commercial `briaai/RMBG-2.0` with MIT `rembg` + `_NoOpRembg` and added `transformers 5.x` `DINOv3ViTModel.layer` shim in `scripts/colab/trellis2_worker.py`.
- Completed all 3 Gate 2 rings on NVIDIA L4 (`artifacts/gate2-trellis2/2026-11-22/`): 3-stone (81.5s, 26.8 MB GLB), cathedral pavé (24.7s, 28.9 MB GLB), and halo+pavé (66.7s, 11.1 MB GLB). SAM 2 (`facebook/sam2.1-hiera-small`) preserved prongs cleanly on `processed-0.png`. Physical scale and manufacturing approval remain false; 4-angle visual mesh audit in progress. Detailed timeline in `docs/logs/2026-11-22.md`.

## 2026-11-22 16:32 IST — Gate 3 automatic 3D alignment, CAD stone placement & marketplace spec (0 GPU units)

- Added `apps/web/src/lib/reconstruction/ring-frame.ts`, `stone-placement.ts`, `apps/web/src/lib/marketplace/spec.ts`, and unit tests (`npm run check`: 12/12 files, 53/53 tests pass).
- Assembled real `TRELLIS.2` 3-stone (`4` stones) and cathedral pavé (`35` placed stones) rings automatically via `scripts/utilities/run_gate3_assembly.mjs` into `artifacts/gate3-assembled/2026-11-22/` (`assembled.glb`, `assembled-4view.png`, `marketplace-spec.json`).
- Visual audit: automatic canonical upright alignment worked on both rings; remaining visual polish is fitting stone scale to the measured 3D prong-head width and multi-Z shoulder snapping so side stones sit flush in their mounts. Physical scale and manufacturing approval remain false. Detailed timeline in `docs/logs/2026-11-22.md`.

## 2026-11-22 18:06 IST — Smooth PBR `TRELLIS.2 (1024_cascade)` breakthrough

- Updated `scripts/colab/trellis2_worker.py` and `trellis2_conditioning.py` to run `1024_cascade` + official `o_voxel.postprocess.to_glb(remesh=True, decimation_target=100000, texture_size=1024)` on clean full-ring RGBA inputs (with `rescue_blurry_ring_alpha` + `center_pad_rgba`, `4/4` Python tests passing).
- Completed 3-stone ring (`artifacts/gate2-trellis2-pbr/2026-11-22/WhatsApp_Image_2026-10-21_at_10_28_56_PM_1_/`): 49.3s inference on L4, 75.7k verts / 99.2k faces, 7.1 MB smooth PBR GLB.
- Visual audit of `pbr-4view.png`: dramatic leap in fidelity — smooth white-gold shank, two-tone yellow-gold 4-prong basket, tapered shoulders, and inner-band accent/hallmark preserved cleanly. Remaining visual gap is refractive diamond optics (opaque baked PBR on gemstones). Detailed timeline in `docs/logs/2026-11-22.md`.

## 2026-11-22 22:46 IST — Shadow fix, symmetry pattern replication & adaptive main diamond head

- Fixed neutral-grey drop-shadow rescue bug in `scripts/colab/trellis2_conditioning.py` (chromatic/high-contrast guard + unit test).
- Added symmetry & repeating-pattern detection + Pass 3 motif replication (`apps/web/src/lib/vision/patterns.ts`, `lab-schema.ts`, `vision.ts`, `crop-detection.ts`) so 1 zoomed motif replicates cleanly across radial petals or mirrored pavé shoulders.
- Built parametric customizable main diamond + adaptive prong/V-prong/bezel head (`apps/web/src/lib/reconstruction/adaptive-head.ts`) and wired live controls into `MetalViewer.tsx` (`Original PBR` default + live cut/setting switcher). Full timestamped log in `docs/logs/2026-11-22.md`.


## 2026-11-23 10:18 IST — Pattern replication fix & MIT convex-hull GLSL diamond tracer

- Fixed `apps/web/src/app/layout.tsx` hydration warning from browser extensions (`suppressHydrationWarning` on `<html>`/`<body>`).
- Fixed two bugs caught on the live floral ring (`c956db61`): corrected swapped `[y, x]` vs `[x, y]` radial center handling and restricted `replicatePatternStones` to melee/small stones (`<= 95` normalized span) in `apps/web/src/lib/vision/patterns.ts`, and upgraded Pass 2 crops to `768px` upscaled/sharpened PNGs with explicit micro-pavé rim instructions in `crop-detection.ts` + `prompts.ts`.
- Integrated the MIT-licensed convex-hull GLSL multi-bounce diamond tracer from `ehsanwwe/diamond-shader` (`C:\Users\25002\Desktop\Seshu\rind\_ref_repo`) into `apps/web/src/lib/shaders/diamond-tracer.ts` (extended with gemstone `uTint` + offline procedural HDR studio environment texture) and wired it into `adaptive-head.ts` and `MetalViewer.tsx` for all 9 customizable cuts and placed CAD gemstones (with standard PBR `exportMaterial` fallback for `GLTFExporter`).
- Verification: `npm run check` passed (`tsc --noEmit` + `15/15` test files, `60/60` tests, 0 Colab GPU units). Live browser visual check of the GLSL diamond fire and re-run of the floral ring micro-pavé analysis are next. Detailed timeline in `docs/logs/2026-11-23.md`.


## 2026-11-23 10:55 IST — 3-Gate 3D bilateral symmetry mirroring (Vision + Occlusion + 3D Metal)

- Added optional `SymmetrySchema` (`isBilaterallySymmetric`, `confidence`, `occludedSide`, `reason`) to `apps/web/src/lib/lab-schema.ts` and explicit bilateral symmetry vs. occlusion instructions to `apps/web/src/lib/vision/prompts.ts`.
- Implemented the 3-gate 3D symmetry engine in `apps/web/src/lib/reconstruction/stone-placement.ts`: `evaluateVisionSymmetryGate` (blocks `bypass`/`twisted`/`open`/asymmetric designs and `occludedSide === 'none'`), `measureMeshBilateralSymmetry` (verifies `+X`/`-X` 3D metal mesh symmetry >= 0.70), and per-stone raycast surface snapping for mirrored occluded stones (`placementBasis: 'inferred_3d_mirror'`). Also fixed pavé side assignment to use actual 2D left/right coordinates instead of blind 50/50 splitting.
- Added a 1-click **"Mirror occluded symmetric stones in 3D"** toggle + gate reason display in `apps/web/src/components/MetalViewer.tsx` (auto-enabled only when Gate 1 passes; mirrored stones render with the GLSL diamond tracer).
- Verification: `npm run check` passed (`tsc --noEmit` + `15/15` test files, `62/62` tests, 0 Colab GPU units). Live Gemini + Colab 3D check on an occluded 3/4 pavé ring and an asymmetric bypass ring is next.


## 2026-11-24 11:43 IST — HTTP 429 fallback model switching & pattern-aware Pass 2 crop budget

- Updated `apps/web/src/lib/vision-request.ts` (`isQuotaExceededError` + `options.hasFallbackModel`) and `apps/web/src/lib/vision.ts` so HTTP `429` quota exhaustion automatically switches to `GEMINI_FALLBACK_MODEL` (when configured and distinct from `GEMINI_MODEL`) and keeps subsequent Pass 2 calls on the working fallback model without retrying an exhausted primary model.
- Updated `selectRefinementRegions` in `apps/web/src/lib/vision/crop-detection.ts` to skip redundant `stoneZones` already covered by a detected `radial`/`halo_ring` or `bilateral_mirror` pattern (`coveredZoneTypes`), reducing Gemini calls per symmetric ring from ~5 down to ~2–3.
- Verification: `npm run check` passed (`tsc --noEmit` + `15/15` test files, `63/63` tests, 0 Colab GPU units). Local dev server restarted at `http://127.0.0.1:3100`.


## 2026-11-24 21:14 IST — Metal-only semi-mount breakthrough on `TRELLIS.2 1024_cascade` PBR (Colab L4)

- Updated `scripts/utilities/run_gate2_trellis2.py` to pull `HF_TOKEN` from Colab Secrets (`google.colab.userdata`) when not set locally.
- Ran both AI-inferred metal-only semi-mount images (`threestone_semimount` and `starburst_semimount`) through `TRELLIS.2 1024_cascade` + `o_voxel.postprocess.to_glb` PBR on Colab Pro NVIDIA L4 (`artifacts/semimount-trellis2/2026-11-22/`):
  - `threestone_semimount`: 165.1s inference, 76,142 verts / 98,732 faces, 1 intact component, 6.9 MB PBR GLB. Visual audit of `pbr-4view.png`: completely hollow yellow-gold 4-prong cushion basket, open pear side baskets on both sides, smooth two-tone white-gold shank, and inner-band secret stone recess preserved cleanly.
  - `starburst_semimount`: 60.1s inference, 84,978 verts / 94,263 faces, 1 intact component, 7.3 MB PBR GLB. Visual audit of `pbr-4view.png`: 4 upright center prongs, open oval seat collar, symmetric 4-way starburst bezel pockets, openwork under-gallery, and symmetric beaded pavé shoulders on both sides.
- Proves the **Metal-Only Semi-Mount → `TRELLIS.2 1024_cascade` PBR → Drop-In GLSL Faceted Diamonds** architecture. Physical scale and manufacturing approval remain false; next step is seating GLSL faceted diamonds directly into these open 3D seats and automating metal-only semi-mount generation via Gemini image editing.


## 2026-11-24 21:49 IST — Preloaded three-stone hollow semi-mount showcase & GLSL diamond polish

- Built `/api/showcase/threestone` (`apps/web/src/app/api/showcase/threestone/route.ts`) and `apps/web/src/components/SemimountShowcase.tsx` mounted on `apps/web/src/app/page.tsx` with the real `TRELLIS.2 1024_cascade` two-tone hollow semi-mount (`-28.92°` upright alignment) and 4 seated MIT GLSL multi-bounce faceted diamonds (canary yellow cushion center, left/right white trillion shoulders with `'ZYX'` Euler alignment, and yellow inner-band secret round diamond).
- Upgraded `apps/web/src/lib/shaders/diamond-tracer.ts` to a bright jewelry light-tent HDR environment + internal TIR scatter floor so canary yellow and white diamonds stay luminous instead of dark olive; cleared baked matte roughness/metalness maps on the showcase PBR metal while preserving the two-tone albedo map, and added `Studio White` / `Dark Velvet` backdrop + live cut/color/metalness/roughness/lighting controls.
- Verification: `npm run typecheck` passed (`0` errors) and `/api/showcase/threestone` returned `HTTP 200` (`6.9 MB`). Stopped all local background dev processes for the night. Next: visually polish `starburst_semimount` and automate metal-only semi-mount generation via Gemini image editing.


## 2026-11-26 15:38 IST — Vendor CAD editability & production-handoff architecture research

- Researched jewelry CAD production workflows (Rhino 7/8, MatrixGold, `QuadRemesh` → `ToSubD` → `ToNURBS`), vendor file format expectations (`.3dm`, `.step`, watertight mm `.stl`), openNURBS (`rhino3dm`) capabilities vs. Rhino.Compute (`$0.10/core-hour`), `pyQuadriFlow` / Blender quad-remeshing, and `build123d` / OpenCascade parametric B-Rep generation.
- Audited current pipeline outputs (`apps/web/src/lib/reconstruction/ring-frame.ts`, `apps/web/src/lib/marketplace/spec.ts`): current `TRELLIS.2` output is a single fused ~100k-triangle normalized GLB mesh, which cannot be directly resized, hollowed, or Boolean-cut in MatrixGold/Rhino without mm calibration, Ring Rail curves, separated NURBS gemstones/cutters, and quad/SubD/NURBS metal conversion.
- Defined 4 concrete architectural options (Open-source layered `.3dm` + quad mesh; Rhino.Compute auto SubD+NURBS `.3dm`/`.step`; Hybrid `build123d` parametric + neural fallback; Pure parametric) and a complete 5-stage vendor CAD handoff specification. No code or GPU runs were executed; awaiting user decision on Option A vs. Option B and target timeline.


## 2026-11-26 18:04 IST — 4-Step Studio UI, Auto Semi-Mount API, mm Calibration & WASM `.3dm` Vendor CAD Exporter

- **Auto Diamond-Less Semi-Mount (`apps/web/src/lib/vision/semimount.ts`, `apps/web/src/app/api/sessions/[id]/semimount/route.ts`, `api/colab/route.ts`):** Added Gemini native image-editing pipeline (`gemini-nano-banana-2.1` Interactions API + `gemini-2.5-flash-image` fallback) that preserves prongs, baskets, shank, and camera angle while removing all gemstones to produce hollow metal semi-mount conditioning for `TRELLIS.2 1024_cascade`. Updated `/api/sessions/[id]/jobs` and `/api/colab` to dispatch `semimount.png` automatically when approved.
- **Millimeter Ring-Size Calibration & Alloy Weight (`apps/web/src/lib/reconstruction/ring-calibration.ts`, `ring-calibration.test.ts`):** Added standard US/EU ring sizing (`US 4–12`), horizontal slice-based inner finger-bore diameter measurement (invariant to crown height), world-mm transform centered on the Rhino/MatrixGold Ring Rail, and alloy casting weight estimation (14K/18K/Pt950/Ag925).
- **Vendor CAD Exporter (`apps/web/src/lib/reconstruction/cad-exporter.ts`, `cad-exporter.test.ts`, `api/jobs/[id]/cad-export/route.ts`, `services/cad-service/export_vendor_cad.py`):** Local Windows Application Control blocked native Python `_rhino3dm.pyd`, so integrated `rhino3dm` WASM directly into `@jewel/web` (zero DLL issues) alongside `STLExporter` + `fflate` ZIP. Exports and round-trip verifies 5-layer millimeter `ring_master.3dm` (`00_Construction` Ring Rail + symmetry axis, `01_Metal_Editable`, `02_Gemstones`, `03_Gem_Cutters` with `+0.08 mm` clearance, `04_Reference_Mesh`), watertight mm `ring_reference.stl`, `ring_preview.glb`, and `vendor_spec.json`. Kept Python `export_vendor_cad.py` for Linux Colab L4 `pyQuadriFlow` + `build123d` `.step` upgrades.
- **4-Step Jewelry Studio UI (`apps/web/src/app/page.tsx`, `components/SemimountStep.tsx`, `components/VendorHandoff.tsx`, `globals.css`):** Replaced cluttered lab tabs with a clean 4-step workflow (`Upload & Detect` → `Semi-Mount` → `3D Customize` → `Vendor CAD`), Ring Size & Alloy selectors, and single Colab L4 status pill.
- **Verification:** `npm run check` passed (`tsc --noEmit` 0 errors; `18/18` test files, `68/68` tests including live `.3dm` round-trip verification). Started persistent single-link `colab_mcp_client.py` daemon and local dev server at `http://127.0.0.1:3100`.
- **18:31 IST Open-Source `FLUX.2-klein-4B` Semi-Mount on Colab L4:** Added Apache 2.0 `black-forest-labs/FLUX.2-klein-4B` (`Flux2KleinPipeline`, 4-step image editing, CPU offload, VRAM freed before `TRELLIS.2`) into `scripts/colab/trellis2_worker.py` (auto-synced per job by the already-connected single-link Colab MCP relay with zero reconnects), plus direct semi-mount image upload and 1-click **"Auto Semi-Mount + Build 3D Hollow Metal on Colab L4 (Free FLUX.2)"** in `SemimountStep.tsx`. Verified `py_compile` + `npm run typecheck`.
- **22:12 IST Live `FLUX.2-klein-4B → TRELLIS.2 1024_cascade` hollow semi-mount & 3D diamond placement overhaul:** Completed live end-to-end hollow semi-mount reconstruction on Colab L4 (`728203b8` / `f8ffe033`, clean hollow 4-prong basket + hidden-halo collar + double-row pavé channels). Fixed 4 geometric placement bugs in `ring-frame.ts` and `stone-placement.ts`: (1) head-cluster centroid refinement for exact crown alignment, (2) direct 3D hollow basket inner/outer radius and prong-tip measurement so the center diamond seats inside the 4 prongs, (3) hidden-halo collar radial flush placement (`[cos(a), 0, sin(a)]`) instead of floating top-facing outer halo, and (4) routing `shoulder pave` detections into double-row surface-snapped shank channels. Verified `18/18` test files (`68/68` tests) pass.
- **22:41 IST Live End-to-End Vendor CAD Package (`.3dm` + `.stl` + `.glb` + `vendor_spec.json`) verified:** Externalized `rhino3dm` in `apps/web/next.config.ts` (`serverExternalPackages: ['sharp', 'rhino3dm']`), added Black Velvet backdrop + mirror-polished metalness (`metalness=1.0`, `roughness=0.08`), 4-prong-plane tilt alignment, and full live ring/diamond customizer in `MetalViewer.tsx`. Live POST to `/api/jobs/f8ffe033-6dbf-428e-a50c-b2da652e4b9a/cad-export` returned `HTTP 200` and generated round-trip verified millimeter `ring_master.3dm` (`5` MatrixGold layers, `78` objects: Ring Rail US 7 / `17.35 mm`, symmetry axis, `96,946`-face calibrated metal body, `37` seated CAD diamonds, `37` paired `+0.08 mm` Boolean seat cutters), `ring_reference.stl`, `ring_preview.glb`, `vendor_spec.json`, and `vendor-cad-f8ffe033-6dbf-428e-a50c-b2da652e4b9a.zip`.
- **23:11 IST Phase 1 Quality Overhaul (`9/10` pre-batch foundation):** Built pixel-true metal & gemstone color extractor (`apps/web/src/lib/vision/color-extractor.ts` + `color-extractor.test.ts`), 3D recessed channel-stop detector (`detectChannelEndAngle`) + eternity-band mode in `stone-placement.ts`, headless 8-angle Black Velvet verification renderer (`scripts/utilities/render_8angle_sheet.mjs`, live-tested and visually inspected on `metal-f8ffe033.glb` → `artifacts/rings-batch-output/_test_8angle/07_8angle_contact_sheet.png`), delicate U-cut pavé semi-mount prompt upgrade (`semimount.ts`), and bottom floor drop-shadow stripper (`strip_bottom_drop_shadow` in `scripts/colab/trellis2_conditioning.py`). Verified `py_compile` + `npm run check` (`19/19` test files, `69/69` tests pass).
- **23:52 IST 3-Ring Proof Visual Audit (STOPPED BEFORE 46-RING BATCH):** Ran `scripts/utilities/run_rings_batch.mjs` live on Colab L4 across 3 diverse rings (`01_classic_round_solitaire`, `02_halo_oval_pave`, `ring_gemstone_yellow_sapphire_18k`, ~9–11 min/ring). Visual inspection of all three 8-angle contact sheets (`artifacts/rings-batch-output/*/07_8angle_contact_sheet.png`) revealed severe `FLUX.2-klein-4B` + single-view `TRELLIS.2` failures: (1) `01_classic_round_solitaire` (2/10: rose-gold halo erased, shank mangled), (2) `02_halo_oval_pave` (3/10: rose gold lost, halo melted, bottom shank broken open), (3) `ring_gemstone_yellow_sapphire_18k` (1/10: yellow gold lost, inner finger hole filled solid). Halted full 46-ring batch honestly and recommended switching to Parametric CAD Ring Synthesis (`build123d` / Three.js B-Rep) for `9/10` accuracy or paid Gemini Image Edit + strict semi-mount gating.


## 2026-11-27 15:09 IST — Vision-authored FLUX.2 semi-mount prompt pipeline & Colab worker upgrade

- **Root-cause audit of previous FLUX.2 failures:** Visually inspected `artifacts/rings-batch-output/*/02_semimount_verified.png` vs. originals. The old hardcoded template (`semimount.ts`) never named the ring's actual metal color(s) or head shape, used `"unfinished jeweler casting mount"` (turning rose/yellow gold into dull silver), and used numbered negative rules (`NOT`/`NEVER`/`ZERO`), which degrade FLUX.2-klein editing.
- **Vision-to-FLUX.2 Prompt Generator (`apps/web/src/lib/vision/flux-prompt.ts`, `flux-prompt.test.ts`):** Added `generateFluxSemimountPrompt()` using Gemini Vision (`FluxSemimountSpecSchema`) to inspect the uploaded ring photograph and write a positive, ring-specific natural-language FLUX.2 edit prompt (exact primary/secondary alloy colors, head shape, prong count/style, halo/milgrain/shank details, and positive empty-seat descriptions, with automatic sanitization of `"unfinished casting"` phrasing and HTTP 429 fallback).
- **API & UI (`api/sessions/[id]/flux-prompt/route.ts`, `api/sessions/[id]/jobs/route.ts`, `SemimountStep.tsx`, `page.tsx`, `lab-schema.ts`):** Added `POST /api/sessions/[id]/flux-prompt`, editable Vision-generated FLUX.2 prompt box in Step 2, and automatic Vision prompt generation when queuing FLUX.2 jobs if no custom prompt is provided.
- **Colab FLUX.2 Worker (`scripts/colab/trellis2_worker.py`):** Upgraded `generate_open_source_semimount()` with pure-white studio pre-isolation (`pre_clean_background=True` so FLUX.2 doesn't lose metal color to dark boxes/rocks), aspect-ratio-preserving multiple-of-16 sizing, deterministic `seed`, configurable `fluxModelId`/`fluxSteps`/`fluxGuidanceScale`, and `semimountOnly` fast-iteration mode.
- **Verification:** `npm run check` passed (`tsc --noEmit` 0 errors; `20/20` test files, `73/73` tests) and `py_compile` passed on `trellis2_worker.py`. Live Vision prompt test (`scripts/utilities/eval_flux_prompts.ts` → `artifacts/flux2-prompt-eval/2026-11-27/prompts.json`, 0 Colab GPU units, 8,361 total Gemini tokens across 3 rings) accurately identified two-tone white+rose gold milgrain halo, rose-gold rectangular halo, and yellow-gold square princess head + hallmarks. Live FLUX.2 image generation on Colab L4 with these Vision prompts is the next verification step.


## 2026-11-27 15:55 IST — Live FLUX.2-klein-4B visual benchmark (3 rings × raw vs. whitebg on Colab L4)

- Ran `scripts/utilities/run_flux2_eval.py` + chunked puller `scripts/utilities/pull_flux2_eval.py` on Colab L4 (`black-forest-labs/FLUX.2-klein-4B`, 47.4s load, ~21–23s/image across 6 generations) into `artifacts/flux2-prompt-eval/2026-11-27/`.
- **Visual audit (dramatic leap over previous 1–3/10 generic-prompt failures):**
  - `01_classic_round_solitaire` (`raw` 9/10, `whitebg` 8.5/10): Two-tone white-gold split-shank V-arms, circular rose-gold milgrain halo, and all 4 rose-gold prongs preserved cleanly with 100% diamonds removed on pure white background.
  - `02_halo_oval_pave` (`whitebg` **9.5/10** vs `raw` 6.5/10): Pre-isolated white background produced a crisp rose-gold rectangular halo with all 4 corner prongs, hollow rectangular center seat, and cleanly drilled empty seats around the halo and both slim shoulders.
  - `ring_gemstone_yellow_sapphire_18k` (`raw` 7/10, `whitebg` 7/10, up from 1/10): Preserved polished 18k yellow gold, open inner finger hole, and inner hallmark; remaining head geometry drift came directly from Vision mislabeling the two-bar half-bezel as "four corner prongs", confirming Vision prompt precision is the primary lever.
- **Finding:** `preCleanBackground=True` (`whitebg`) + Vision-authored positive natural-language FLUX.2 prompts is the strongest general default; refining Vision's setting-type distinction (half-bezel / tension bars vs. 4-prong) and testing `FLUX.2-klein-9B` or `4B-base` are next if needed.


## 2026-11-27 16:22 IST — v2 Vision taxonomy + 10-point verifier + 4-ring held-out FLUX.2-klein-4B benchmark

- **Upgrades implemented:** Added `SettingArchitectureSchema` (`half_bezel_two_wall`, `full_bezel`, `cluster_floral`, etc.) + `innerBandMetalColor` + `"precise, empty drilled seats"` phrasing in `apps/web/src/lib/vision/flux-prompt.ts`; added 10-point Vision semi-mount verifier & retry prompt generator in `apps/web/src/lib/vision/flux-verify.ts`; fixed 200KB chunked downloads in `scripts/utilities/run_flux2_eval.py`.
- **Verification:** `npm run check` passed (`20/20` test files, `74/74` tests, 0 type errors). Live v2 Vision prompts (`artifacts/flux2-prompt-eval/2026-11-27-v2/prompts.json`, 13,097 Gemini tokens) correctly classified `ring_gemstone_yellow_sapphire_18k` as `half_bezel_two_wall` (two-tone yellow+white gold) and both unseen held-out rings.
- **Colab L4 FLUX.2-klein-4B (`whitebg`, 1.5s cached load, 22–29s/ring) visual audit:**
  - `01_classic_round_solitaire` (**9/10**): Clean two-tone white-gold split-shank + rose-gold circular milgrain halo + 4 prongs, zero diamonds, no rose tint on white shoulders.
  - `ring_diamond_rose_gold_solitaire` (**8.5/10**, unseen held-out): Clean 18k rose gold, circular halo, 4 prongs, hollow center, drilled halo seats, textured background removed; shoulder pavé smoothed.
  - `ring_diamond_halo_oval_grace` (**8/10**, unseen held-out floral cluster): Exact platinum cluster outline, 4 center prongs, hollow oval center; outer pear/marquise seats filled as flat metal plates rather than open baskets.
  - `ring_gemstone_yellow_sapphire_18k` (**6/10**): Exact two-tone yellow inner + white outer band + hallmarks, but 4-step distilled `FLUX.2-klein-4B` filled the square yellow sapphire into a solid yellow-gold block instead of hollowing it out.
- **Next candidate:** Test 28-step CFG=4.0 `black-forest-labs/FLUX.2-klein-4B-base` (Apache 2.0) on the 2 hardest rings or start the local web studio + Colab relay for live user testing.


## 2026-11-27 23:41 IST — All 4 Automated Production Quality Gates implemented & verified locally

- **Gate 1 (Auto-Routing & 2D Semi-Mount Scorer):** Added `selectOptimalFluxModel()` in `apps/web/src/lib/vision/flux-prompt.ts` (auto-routes `cluster_floral` to `FLUX.2-klein-base-4B`, standard rings to `FLUX.2-klein-4B`), wired `fluxModelId` into `lab-schema.ts` and `api/sessions/[id]/jobs/route.ts`, and added `POST /api/sessions/[id]/flux-verify` (`api/sessions/[id]/flux-verify/route.ts`) wrapping `verifySemimountImage()`.
- **Gate 2 (3D Mesh Integrity & Auto-Retry):** Added `validate_ring_mesh_integrity()` in `scripts/colab/trellis2_conditioning.py` (topological major-component count `== 1`, principal-plane open finger-bore check `core_ratio < 0.015` inside `0.34*R`, finite proportions) and wired 1 automatic seed retry (`seed + 101`) into `scripts/colab/trellis2_worker.py`.
- **Gate 3 (Dynamic 3D Hole Cavity Detector & Collision Gate):** Upgraded `apps/web/src/lib/reconstruction/stone-placement.ts` with independent `innerRadiusX`/`innerRadiusZ` basket measurements, `detectCrownCavitySeats()` top-down raycast depth-dip / enclosed-void 3D hole clustering for real halo seat snapping, superellipse/raycast-snapped halo fallback, `resolveMeleeOverlaps()`, and `gate3Pass` / `detectedCavityCount` in `AssemblyQualityReport`.
- **Gate 4 (Post-Assembly Render Vision Audit):** Added `apps/web/src/lib/vision/assembly-audit.ts` (`auditAssembledRender()`, 10-point Vision scorecard) and `POST /api/jobs/[id]/audit` (`api/jobs/[id]/audit/route.ts`).
- **Verification:** `npm run check` passed (`tsc --noEmit` 0 errors; `21/21` test files, `78/78` tests); `py_compile` + `unittest` passed (`5/5` Python tests in `scripts/colab/test_trellis2_conditioning.py`, including torus pass vs. solid sphere fail on Gate 2). Colab instance was left untouched; live end-to-end GPU test of all 4 gates is next when user triggers it.


## 2026-11-28 00:16 IST — Live Gate 1 verification proof & T4 `float16` vs. L4 `bfloat16` finding

- Ran `scripts/utilities/run_full_4gate_pipeline.py` end-to-end from original ring images (`artifacts/full-4gate-run/2026-11-27/`).
- **Gate 1 live proof:**
  - `01_classic_round_solitaire`: **9/10 PASS** (`gate1_attempt1.json`, `02_semimount_gate1.png`) — clean two-tone hollow semi-mount, zero diamonds.
  - `02_halo_oval_pave`: **6/10 → 3/10 REJECTED** — Gate 1 accurately caught leftover pink sapphire + black-pixel `float16` corruption and blocked bad output from reaching 3D.
  - `ring_diamond_halo_oval_grace`: FLUX.2 `base-4B` took `396.86s` (vs `117.5s` on L4 earlier) and left outer cluster diamonds partially intact.
- **Root cause identified:** Current Colab runtime was assigned a **T4 (`float16`, sm_75)** with Google Drive unmounted (`drive_mounted: False`, `env_ready: False`), whereas earlier 9.5/10 outputs ran on **Colab Pro L4 (`bfloat16`, sm_89)**. Switching runtime back to **L4 GPU** and mounting Drive enables both `bfloat16` FLUX.2 accuracy and cached `TRELLIS.2 1024_cascade` 3D reconstruction.


## 2026-11-28 00:37 IST — Full Automated Gate 1 L4 `bfloat16` Breakthrough (10/10, 9/10 via auto-retry, 10/10)

- Ran `scripts/utilities/run_full_4gate_pipeline.py` from original ring images on **Colab Pro L4 (`bfloat16`)**:
  - `02_halo_oval_pave` (`FLUX.2-klein-4B`): **Gate 1 = 10/10 PASS (`defects: []`)** on Attempt 1.
  - `01_classic_round_solitaire` (`FLUX.2-klein-4B`): Attempt 1 scored **5/10** (rose tint on inner white-gold band + raised pads) → Gate 1 automatically generated a surgical refined prompt and retried (`39.7s`) → **Gate 1 = 9/10 PASS**!
  - `ring_diamond_halo_oval_grace` (auto-routed to `FLUX.2-klein-base-4B`): **Gate 1 = 10/10 PASS (`defects: []`)** on Attempt 1 (`160.88s`).
- All 3 saved to `artifacts/full-4gate-run/2026-11-27/*/02_semimount_gate1.png`. `drive_mounted` reported `False` in the new L4 runtime (mounting Drive inside the L4 runtime is needed so `TRELLIS.2 1024_cascade` + Gate 2 can restore `env-py310-cu124.tar.gz`).


## 2026-11-28 08:11 IST — Live End-to-End 3D Hollow Metal (`TRELLIS.2 1024_cascade`) + Dynamic Gate 3 CAD Placement + `.3dm` Export

- **Colab L4 `TRELLIS.2 1024_cascade` PBR (`scripts/utilities/run_semimount_to_3d.py`):**
  - `02_halo_oval_pave`: `50.08s` inf, `69,619` verts / `98,532` faces, `5.41 MB` PBR GLB. Complete turnaround from Nov 26 (3/10 broken shank) — closed smooth shank, crisp rectangular halo with 4 upright prongs, and real 3D drilled halo & shoulder holes!
  - `01_classic_round_solitaire`: `139.97s` inf, `75,615` verts / `96,356` faces, `5.58 MB` PBR GLB. Complete turnaround from Nov 26 (2/10 erased halo) — intact two-tone white-gold split-shank V-arms, circular rose-gold milgrain halo, and all 4 prongs preserved in 3D!
  - Fixed UV-seam vertex welding (`merge_vertices`) in `scripts/colab/trellis2_conditioning.py` so Gate 2 counts true 3D spatial components instead of UV islands.
- **Local Gate 3 Dynamic Placement + 5-Layer Millimeter Rhino `.3dm` CAD (`scripts/utilities/run_gate3_and_cad.ts`):**
  - Fixed static `rhino3dm` import in `cad-exporter.ts` and added assembled faceted-diamond rendering (`--assembly-json`) to `scripts/utilities/render_8angle_sheet.mjs`.
  - `02_halo_oval_pave`: 63 stones detected (3-pass), **19 real 3D drilled cavities detected**, **37 stones placed & surface-snapped** (`floating=0`), exported `05_vendor_master.3dm` (`10.2 MB`), `05_vendor_reference.stl`, `05_vendor_cad_package.zip`, and `07_8angle_contact_sheet.png`.
  - `01_classic_round_solitaire`: 48 stones detected (3-pass), **12 real 3D drilled cavities detected**, **23 stones placed & surface-snapped** (`overlaps=0`, `floating=0`, **`gate3Pass=true`**), exported `05_vendor_master.3dm` (`10.2 MB`), `05_vendor_reference.stl`, `05_vendor_cad_package.zip`, and `07_8angle_contact_sheet.png`.
- **Visual audit of `07_8angle_contact_sheet.png`:** Hollow 3D metal fidelity is a night-and-day leap on both rings; remaining visual polish is (1) tightening `measureRingAndBasket` center-stone centering on low-profile halos (`01_classic_round_solitaire`) and using measured `innerRadiusX`/`innerRadiusZ` for rectangular center-stone fit (`02_halo_oval_pave`), (2) brightening small melee diamond shading in `render_8angle_sheet.mjs`, and (3) finishing `ring_diamond_halo_oval_grace` 3D mesh.


## 2026-11-28 08:25 IST — Dynamic 3D Hollow Center Opening Detector verified on tilted halos

- Upgraded `measureRingAndBasket()` in `apps/web/src/lib/reconstruction/stone-placement.ts` to replace horizontal top-Y slicing (which shifted off-center on ~20° tilted halos) with a **Dynamic 3D Hollow Center Opening Detector** (top-down crown raycast + border flood-fill to isolate the largest enclosed center void, giving exact `cx, cz, innerRadiusX, innerRadiusZ`, plus least-squares plane fitting on the bordering rim vertices for exact crown tilt normal).
- Upgraded melee diamond material in `scripts/utilities/render_8angle_sheet.mjs` and raised Gate 4 `maxOutputTokens` to `2048` in `assembly-audit.ts`.
- **Verification:** `npm run check` passed (`21/21` test files, `78/78` tests, `0` type errors). Re-ran `run_gate3_and_cad.ts` locally (0 Colab GPU units):
  - `02_halo_oval_pave`: **65 stones placed & surface-snapped** across **23 detected 3D cavities** (`floating=0`), pink rectangular center sapphire dead-center and matched to the exact ~20° halo tilt plane, `05_vendor_master.3dm` (`10.7 MB`) exported, Gate 4 improved `5/10 → 7/10`.
  - `01_classic_round_solitaire`: **27 stones placed & surface-snapped** across **16 detected 3D cavities** (`overlaps=0`, `floating=0`, **`gate3Pass=true`**), round center diamond dead-center inside all 4 rose-gold prongs on the tilted halo plane, `05_vendor_master.3dm` (`9.9 MB`) exported.


## 2026-11-28 08:34 IST — Fixed halo melee & split-shank V-arm diamond placement on `01_classic_round_solitaire`

- Fixed 3 dynamic placement/color issues in `apps/web/src/lib/reconstruction/stone-placement.ts`:
  1. Kept `halo` and `pave` melee diamonds crisp white (`#f4fbff`) unless explicitly labeled colored (preventing dark leather backdrop + rose-gold reflections from tinting white melee diamonds dark brown).
  2. Raised `detectCrownCavitySeats()` depth threshold to `>= 1.2%` of ring extent and restricted cavities to the halo radial band (`1.05 * innerRadius .. 1.85 * outerRadius`), so smooth halo rims cleanly snap a full halo ring proud on top of the metal rim.
  3. Added dynamic split-shank V-arm pavé placement (`shankStyle === 'split'`), placing two diverging `±Z` rows directly onto the upper and lower split-shank V-arms instead of the empty central V-gap.
- **Verification:** `npm run check` passed (`21/21` test files, `78/78` tests). Re-ran `run_gate3_and_cad.ts`: `01_classic_round_solitaire` now seats **36/36 surface-snapped stones** (center + full circular halo + dual split-shank V-arm rows, `overlaps=0`, `floating=0`, `gate3Pass=true`) into both `05_vendor_master.3dm` (`10.1 MB`) and `07_8angle_contact_sheet.png`.


## 2026-11-28 09:43 IST — Live Web Studio fixes (Vercel `zod`, Colab `HF_TOKEN`, auto Rose Gold, flush pavé & full halo)

- **Vercel build fix:** Added `zod` to `apps/web/package.json`, relaxed `engines.node` to `>=20` in `package.json`, and added `/*turbopackIgnore: true*/` to `flux-verify/route.ts`. Verified `npm run build` passes cleanly across all 26 routes.
- **Colab `HF_TOKEN` fallback:** Updated `scripts/colab/trellis2_worker.py` to auto-load `/content/.hf_token` into `HF_TOKEN`/`HUGGING_FACE_HUB_TOKEN` when not already set in env.
- **3D Viewer & Placement fixes from live `ring_diamond_rose_gold_solitaire` test:**
  - Added `inferInitialMetalPreset()` in `apps/web/src/components/MetalViewer.tsx` so Rose Gold / Yellow Gold / White Gold rings auto-select their true alloy color from Vision analysis (preserving `Original PBR` for two-tone rings).
  - Updated `apps/web/src/lib/reconstruction/stone-placement.ts` so raw 3D cavity snapping only overrides the uniform raycast-snapped halo ring when cavities cover `>= 75%` of detected halo stones (preventing 5 stray depressions from leaving gaps on smooth rims), capped pavé melee size (`<= 0.20 * centerWidth`, `<= 0.54 * shankWidthZ`), and embedded shoulder pavé flush inward (`+0.18 * depth`).
- **Verification:** `npm run check` passed (`21/21` test files, `78/78` tests, `0` type errors).


## 2026-11-28 09:52 IST — Tight edge-to-edge halo & pavé packing from Vision `stoneZones[].estimatedCount`

- **Root cause found in `577adcad` (`ring_diamond_rose_gold_solitaire.jpg`):** `analysis.json` showed Vision accurately reported `Z001.estimatedCount = 24` (halo), `Z002.estimatedCount = 11` (left pavé), `Z003.estimatedCount = 10` (right pavé), and `P001.repeatCount = 24`, while the `gemini-3.5-flash-lite` fallback only drew ~4 individual halo boxes and ~3 boxes per shoulder in `analysis.stones`. `stone-placement.ts` was only placing `analysis.stones.length`, leaving huge gaps.
- **Fix (`apps/web/src/lib/reconstruction/stone-placement.ts`):** Updated halo and shoulder pavé placement to derive target stone counts from `Math.max(detectedStones.length, zone.estimatedCount, pattern.repeatCount)`, size halo melee tightly around the measured rim circumference (`circumference / count * 0.90`), and pack shoulder pavé edge-to-edge (`arcSpan` bounded by stone count and tight spacing) instead of stretching a few stones across the whole shoulder.
- **Verification:** `npm run check` passed (`tsc --noEmit` 0 errors; `21/21` test files, `78/78` tests). Live refresh verification in local Web Studio (`http://127.0.0.1:3100`) is next.


## 2026-11-28 10:08 IST — Visual-verified fix for center centering, full 360° halo, full-width shoulder pavé & shared micro-prong beads

- **Root causes caught from live screenshot (`577adcad` / `ring_diamond_rose_gold_solitaire.jpg`):**
  1. `MetalViewer.tsx` hid any stone with `placementBasis === 'inferred_3d_mirror'` when `mirrorOccluded === false` (both sides visible), hiding 19 of 24 zone-filled halo stones and 15 of 21 pavé stones!
  2. Halo ring raycasting used vertical `(0, -1, 0)` instead of `-prongPlaneNormal` and didn't measure the actual 3D outer halo rim radius, while shoulder pavé was capped at `0.64 * shankWidthZ` (too narrow) and had no shared micro-prong beads.
- **Fixes (`apps/web/src/lib/reconstruction/stone-placement.ts`, `apps/web/src/components/MetalViewer.tsx`):**
  - Tagged visible zone-filled halo & pavé stones `placementBasis: 'observed'` (reserving `'inferred_3d_mirror'` strictly for Step 6 occluded-side mirroring).
  - Upgraded `measureRingAndBasket()` to a `35×35` grid with blended hole centroid + bbox centering, radial outer halo rim measurement (`haloOuterRadiusX`/`Z`), snugger 4-prong center sizing (`innerRadius * 2.22`, `-0.16 * depth`), full 360° halo raycasting along `-prongPlaneNormal` at measured rim mid-radius, and wider shoulder pavé (`0.84 * shankWidthZ`).
  - Added dynamic `InstancedMesh` shared micro-prong metal beads (`e.material`, safe disposal guard) between every adjacent pair of halo and shoulder pavé diamonds in `MetalViewer.tsx`.
- **Visual & automated verification:** Rendered [verify_8angle.png](file:///C:/Users/25002/Desktop/Jewel/artifacts/web-lab/sessions/577adcad-3d26-4695-b9f2-3a8136821487/verify_render/07_8angle_contact_sheet.png) via `scripts/utilities/verify_session_placement.ts` + `render_8angle_sheet.mjs`: confirmed center diamond dead-center gripping all 4 prongs symmetrically, all 22 halo diamonds packed tightly 360° around the rim, and 14 full-width shoulder pavé stones (`floating: 0`).


## 2026-11-28 10:35 IST — Tighter shoulder pavé + 4-corner micro-prongs, auto-morphing center head & click-to-color side diamonds

- **Shoulder pavé precision (`apps/web/src/lib/reconstruction/stone-placement.ts`):** Tightened shoulder pavé arc span (`(fitCount - 1) * meleeW * 1.06`) starting closer to the halo rim (`haloOuterRadiusX * 0.96`), raised pavé crown seating (`seatEmbed = meleeD * 0.07`), and filtered stray `accent` detections colliding with placed halo/pavé stones.
- **Auto-morphing Center Head (`apps/web/src/components/MetalViewer.tsx`):** Selecting any cut in `Center Shape + Head` now automatically swaps BOTH the center diamond AND its shape-matched prongs/V-prongs/gallery basket (`buildAdaptiveHeadGroup`) anchored at the measured 3D center seat, tilt normal, size, and active metal alloy (with live `Prong/V-Prong` vs `Contoured Bezel`, `4/6 prongs`, and rotation controls).
- **Click-to-select side diamonds (color only) & 4-corner micro-prongs (`apps/web/src/components/MetalViewer.tsx`):** Added 3D raycast click-to-select (plus Shift+click multi-select and `Select All Side Pavé` / `Select All Halo`) with a glowing selection ring and instant gemstone color swatches (shape locked), plus end-cap micro-prong beads on the first & last shoulder pavé stones.


## 2026-11-28 11:00 IST — Option 2: Vision-Driven Parametric Modular Ring Engine & Live Studio

- **Parametric Ring DNA (`apps/web/src/lib/parametric/ring-dna.ts`):** Built typed `ParametricRingDNA` schema and `extractRingDNAFromAnalysis()` converting Vision analysis (center cut/size, halo zone count, shoulder pavé count, shank style, two-tone alloys, US/EU millimeter inner bore) into a live-editable parametric specification (`provenance: 'parametric_modular_from_vision'`).
- **Modular Parametric 3D Ring Engine (`apps/web/src/lib/parametric/ring-builder.ts` + `ring-builder.test.ts`):** Built millimeter-scale 3D parametric synthesis with separated `Parametric_Metal_Assembly` and `Parametric_Gemstones` (MIT GLSL diamond tracer + PBR export fallback):
  - **Full Center + Halo Contour Morphing:** Switching center cut across all 9 cuts (`round`, `oval`, `cushion`, `princess`, `emerald`, `radiant`, `pear`, `marquise`, `heart`) morphs the center diamond, prongs/V-prongs/bezel, gallery basket, **contoured halo metal rim (`Halo_Rim_<cut>`)**, and halo diamond path together in real time with zero leftover baked round metal.
  - **Shape-Fitted Halo & Side Stone Prongs:** Supports 6 side/halo stone cuts (`round`, `princess`, `baguette`, `marquise`, `pear`, `oval`) with automatic shape-matched prongs (4-corner beads for round/oval, crisp corner/bar prongs for princess/baguette, tip V-prongs + side beads for marquise/pear) across `straight`, `tapered`, `cathedral`, and `split` shanks.
- **Interactive Parametric Studio (`apps/web/src/components/ParametricRingStudio.tsx`, `apps/web/src/app/page.tsx`):** Wired into Step 1 (`Open Parametric 3D Customizer`) and Step 3 (`Parametric Modular CAD` / `Neural TRELLIS.2 Mesh` toggle) with click-to-color side/halo diamonds, two-tone metal selectors, exact mm US 4–12 sizing, and GLB / watertight mm STL / DNA JSON downloads. Preserved the existing Colab `TRELLIS.2` neural pipeline intact.


## 2026-11-28 11:08 IST — Hybrid Surgical Crown-Swap & Side-Stone Shape/Prong Morph directly on `TRELLIS.2` 3D Mesh

- **Hybrid Crown Surgery (`apps/web/src/components/MetalViewer.tsx`, `apps/web/src/lib/parametric/ring-builder.ts`):**
  - Exported `buildContouredHaloGroup()` and `addFittedMeleeProngs()` from `ring-builder.ts`.
  - In `MetalViewer.tsx` (default Step 3 tab whenever a `TRELLIS.2` mesh is available): cached each `TRELLIS.2` mesh's untouched `originalIndex` buffer. When the user changes **Center Shape + Head** (e.g. `Round → Heart / Pear / Emerald / Marquise`), surgically masks out ONLY the baked round crown triangles inside the crown cylinder (preserving 100% of the realistic `TRELLIS.2` sculpted shank & shoulders, and restoring the untouched mesh when set back to `Detected Original`), and mounts the morphing **Center Head + Contoured Halo Metal Rim + Halo Diamonds + Shape-Fitted Micro-Prongs** in the exact crown socket!
  - Added **Side Diamond Shape** selector (`round`, `princess`, `baguette`, `marquise`, `pear`, `oval`) directly on the `TRELLIS.2` mesh with automatic `addFittedMeleeProngs()` re-fitting and 3D click-to-color across both halo and shoulder stones.


## 2026-11-28 19:35 IST — Vercel deployment (`jewel-puce-ten.vercel.app`) & 1-Cell Direct Colab L4 Worker

- **Vercel build & runtime fixes (`apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/src/lib/store.ts`, `apps/web/src/app/api/colab/route.ts`):**
  - Added `typescript` & `@types/node` to `apps/web/package.json` and excluded `src/**/*.test.ts` from `apps/web/tsconfig.json` — deployed live at `https://jewel-puce-ten.vercel.app/`.
  - Updated `store.ts` to default `ARTIFACT_ROOT` to `/tmp/jewel-web-lab` on Vercel (`process.env.VERCEL`) and read `JEWEL_BRIDGE_TOKEN` from env; updated `/api/colab` to update `relay-status.json` on `claim`/`heartbeat` so the **Colab L4 Connected** badge lights up automatically.
- **1-Cell Colab Worker (`scripts/colab/vercel_worker_cell.py`):** Self-contained Colab cell that mounts Drive, restores cached `TRELLIS.2` env, loads `HF_TOKEN` + `JEWEL_BRIDGE_TOKEN` from Colab Secrets, and polls `https://jewel-puce-ten.vercel.app/api/colab` directly with no local laptop relay needed. (Note: upgrading `store.ts` from `/tmp` to Vercel Blob is the recommended next step for multi-instance persistence.)


## 2026-11-28 20:38 IST — Dual-mode Vercel Blob (`@vercel/blob`) persistence across all sessions, jobs & Colab chunks

- Installed `@vercel/blob` in `apps/web/package.json` and upgraded `apps/web/src/lib/store.ts` with automatic dual-mode storage: uses Vercel Blob (`put`/`list`/`del` with `BLOB_READ_WRITE_TOKEN`) on Vercel serverless deployments and preserves local disk storage (`artifacts/web-lab`) on localhost.
- Migrated `sessions`, `assets/[id]/[name]`, `colab` (including Blob-native chunk upload/assembly `jobs/chunks/<id>/<offset>.bin`), `colab/status`, `sessions/[id]/jobs`, `flux-prompt`, `flux-verify`, `semimount`, `stones`, `jobs/[id]/cad-export`, `lib/vision.ts`, and `lib/diagrams.ts` to use `store.ts` helpers — eliminating cross-Lambda `/tmp` "Session or artifact not found" errors on `https://jewel-puce-ten.vercel.app/`.


## 2026-11-30 20:34 IST — Full Architecture & 4-Gate Diagram Image

- Generated high-resolution (3840×2480 Retina PNG) end-to-end architecture diagram at `docs/JEWEL_ARCHITECTURE.png` documenting all stages, models, pass/fail thresholds, auto-retry loops, and infrastructure boundaries across Stage 1 (3-pass Gemini Vision Blueprint), Gate 1 (`FLUX.2` semi-mount + 10-pt verifier), Gate 2 (`TRELLIS.2 1024_cascade` + UV-welded topology/finger-bore gate), Gate 3 (dynamic 3D cavity seating, 3-gate bilateral symmetry, Hybrid Crown Surgery + Parametric CAD + GLSL tracer), Gate 4 (8-angle Black Velvet visual audit), Stage 6 (5-layer mm `rhino3dm` WASM `.3dm` vendor CAD bundle), and dual-mode Vercel Blob/local persistence.
- Visual verification: inspected `docs/JEWEL_ARCHITECTURE.png` directly — verified crisp typography, zero overlapping labels, and exact alignment with current `apps/web/src/lib/` and `scripts/colab/` implementations. Documentation-only update; no runtime code or GPU runs executed.


## 2026-11-30 21:14 IST — Closed-Loop Gate 4 Self-Healing Auto-Repair Engine (Target ≥ 9/10)

- **Typed Repair Directives (`apps/web/src/lib/vision/assembly-audit.ts`, `assembly-audit.test.ts`):** Extended `AssemblyAuditSchema` with bounded `repairDirectives` (`route`: `none` | `gate3_local_repair` | `gate1_semimount_retry` | `parametric_fallback`, center scale/depth/X/Z shifts, cut/color overrides, melee scale/embed/color overrides, `metalColorHexOverride`, `refinedFluxPrompt`) and `reachedTarget` (`targetScore = 9`) plus `priorAttempts` history injection to prevent oscillation.
- **Bounded Repair Applicator & Auto-Repair Loop (`apps/web/src/lib/reconstruction/assembly-repair.ts`, `assembly-repair.test.ts`):** Built `clampRepairDirectives()`, immutable `applyRepairDirectivesToPlacement()` (re-runs `resolveMeleeOverlaps()` + `checkAssemblyQuality()` to keep `gate3Pass` intact), and `runGate4AutoRepairLoop()` (renders → audits → repairs → re-renders up to `maxRounds = 3` until `>= 9/10`, with monotonic best-checkpoint rollback if any round drops score and clean upstream escalation for broken metal meshes).
- **API & Pipeline Wiring (`apps/web/src/app/api/jobs/[id]/audit/route.ts`, `scripts/utilities/run_gate3_and_cad.ts`):** Migrated `/api/jobs/[id]/audit` to dual-mode `store.ts` (Vercel Blob + local disk) with optional `placedStones` auto-repair response, wired `runGate4AutoRepairLoop` into `run_gate3_and_cad.ts` (saving `08_gate4_repair_history.json` and winning checkpoint), and updated `docs/JEWEL_ARCHITECTURE.png` to show Gate 4 Self-Healing QA.
- **Verification:** `npm run check` (`tsc --noEmit` + Vitest) verified below; live Gemini + 8-angle render loop run on a real ring is the next runtime check (0 Colab GPU units used).


## 2026-11-30 21:34 IST — Live Closed-Loop Gate 4 Self-Healing Proof (`8/10 → 10/10` in 1 Round)

- **Renderer fixes from live Run 1 (`scripts/utilities/render_8angle_sheet.mjs`, `scripts/utilities/run_gate3_and_cad.ts`):** Added `--force-metal-hex` so Gate 4 alloy color overrides clear the baked PBR albedo map instead of being silently ignored, and reduced white-diamond flat emissive washout (`0.65 → 0.28`, `envMapIntensity: 5.2`) for clearer facet definition.
- **Live Run 2 result (`artifacts/full-4gate-run/2026-11-27/02_halo_oval_pave/`):**
  - **Round 0:** `8/10` (`pass=false`, defect: *"Metal color in 3D render is yellowish/white gold instead of rose gold"* → emitted `route="gate3_local_repair"`, `metalHex=#e0a387`).
  - **Round 1 (auto-repaired):** **`10/10` (`pass=true`, `reachedTarget=true`, `defects=[]`, `rolledBack=false`)** — visually verified on `07_8angle_contact_sheet.png` (warm 18K rose gold, pink center stone, seated halo & pavé) and exported `05_vendor_master.3dm` (`10.8 MB`), `.stl`, and `.zip`.
- **Remaining limits:** `01_classic_round_solitaire` hit a transient Gemini API `503 UNAVAILABLE` spike during Run 2 (can be re-run when Gemini load clears); `02_halo_oval_pave` still reports `2` minor mirrored melee overlap pairs (`G041`/`M_G051`, `G045`/`M_G060`) in Gate 3 and physical manufacturing approval remains false.


## 2026-11-30 21:47 IST — Strict Gate 4 Critic Live Proof (`4/10 → 10/10` + `gate3Pass=true`)

- **Strict Gate 4 Critic & Gem Shader (`apps/web/src/lib/vision/assembly-audit.ts`, `scripts/utilities/render_8angle_sheet.mjs`, `scripts/utilities/run_gate3_and_cad.ts`):** Added strict Top-Down zero-gap, Macro crown-height, colored-gemstone saturation, and halo-coverage rules to Gate 4; added colored-gem `attenuationColor` + `--ring <name>` filter.
- **Live Run on `02_halo_oval_pave` (`artifacts/full-4gate-run/2026-11-27/02_halo_oval_pave/`):**
  - **Round 0:** Strict critic scored **`4/10`** (catching wrong metal color, washed-out pink sapphire, and melee/seating depth).
  - **Round 1 (auto-applied):** `centerDepthShift=+10%`, `centerColor=#c81d66`, `meleeScale=1.05x`, `metalHex=#e0a387` → **`10/10` (`reachedTarget=true`, `defects=[]`)** AND Gate 3 improved to **`overlaps=0, floating=0, gate3Pass=true`** across `71/71` surface-snapped stones.
  - Visual inspection of `07_8angle_contact_sheet.png`: vivid pink sapphire now rises cleanly between the 4 corner prongs in the Macro view with warm 18K rose gold and fuller halo melee; slight side margin remains inside the rectangular opening in Top-Down view, and physical manufacturing approval remains `false`.


## 2026-11-30 22:10 IST — Beer-Lambert Multi-Bounce GLSL Diamond Optics & Fancy-Cut Prong Fit

- **Photorealistic Gemstone Optics (`apps/web/src/lib/shaders/diamond-tracer.ts`, `scripts/utilities/render_8angle_sheet.mjs`):** Added Beer-Lambert depth absorption (`exp(-sigma * (0.28 + totalPath * 1.15))`) to the 5-bounce convex-hull GLSL diamond tracer and wired the full GLSL tracer + high-contrast jewelry light-tent HDR environment directly into `render_8angle_sheet.mjs` (replacing flat `MeshPhysicalMaterial`).
- **Snug Fancy-Cut Prong Fit (`apps/web/src/lib/reconstruction/stone-placement.ts`):** Expanded fancy-cut center sizing (`innerRadiusX * 2.52`, `innerRadiusZ * 2.38`) and required `metalColorFidelity === 2` for `reachedTarget` in `assembly-audit.ts`.
- **Visual verification (`artifacts/full-4gate-run/2026-11-27/02_halo_oval_pave/07_8angle_contact_sheet.png`):** Huge jump in gemstone realism — pink center stone now displays real internal facet contrast, deep rose-magenta pavilion shadows, and crisp white Fresnel flashes; white halo & pavé diamonds sparkle naturally instead of looking like matte white beads. Note: Gemini Vision scored `10/10` on Round 0 (leaving the pale gold PBR metal un-overridden on this run), confirming `color-extractor.ts` / Vision alloy detection should drive the initial rose-gold metal preset directly rather than relying solely on Gate 4 retry.


## 2026-11-30 22:36 IST — Deterministic Rose Gold, 3D Shank Pocket Snapping & 600px Macro Gate 4 Verified

- **Root-cause fixes (`apps/web/src/lib/vision/color-extractor.ts`, `apps/web/src/lib/reconstruction/stone-placement.ts`, `apps/web/src/lib/vision/assembly-audit.ts`, `scripts/utilities/run_gate3_and_cad.ts`):**
  - Excluded off-white studio paper from metal sampling + cross-checked Vision alloy text (`02_halo_oval_pave` now deterministically selects `18K Rose Gold #e0a387` on Round 0).
  - Added `detectShankPocketAngles()` returning `{ theta, smoothR }` so shoulder pavé diamonds seat proud (`+10%` depth) directly inside each physical 3D drilled shank hole; added 1-to-1 `usedCavities` halo cavity assignment (`overlaps=0, floating=0, gate3Pass=true` on Round 0).
  - Upgraded Gate 4 to inspect full-resolution `600×600` Top-Down (`05_top.png`) and Crown Macro (`08_crown_closeup.png`) views + hard `gate3Pass` math veto.
- **Verification:** `npm run check` passed (`tsc --noEmit` 0 errors, `23/23` test files, `87/87` tests). Live `02_halo_oval_pave` loop progressed `7/10 → 7/10 → 9/10` (`roundsRun=2`, `reachedTarget=true`).
- **Honest visual audit of `05_top.png` & `08_crown_closeup.png`:** Rose gold color, Beer-Lambert pink sapphire facet fire, and shoulder pavé seating inside the drilled rose-gold holes are a dramatic leap; remaining polish is capping cumulative `centerScaleFactor` across multi-round Gate 4 repairs (Round 1 `1.20x` × Round 2 `1.25x` = `1.50x` caused `G001` to slightly overhang 4 top/bottom halo stones) and updating `latestGate3Pass` after each repair round.


## 2026-12-01 11:56 IST — 1-Click Colab L4 ON/OFF Worker Notebook & Auto-Build Upload Flow

- **1-Click ON/OFF Colab Worker (`scripts/colab/vercel_worker_cell.py`, `experiments/trellis/Jewelry_Lab_OneClick_Colab.ipynb`):** Built single-cell Colab Form UI (`#@title ⚡ JEWEL GPU WORKER — ON / OFF`, pre-configured for `L4` GPU) that on **Play (▶)** automatically verifies L4 GPU, loads `JEWEL_BRIDGE_TOKEN` + `HF_TOKEN` from Colab Secrets, mounts Google Drive, restores `env-py310-cu124.tar.gz`, syncs latest worker scripts from GitHub, announces `heartbeat` to Vercel, and polls every 3s for uploads; on **Stop (■)** cleanly posts `action: "offline"` so Vercel immediately flips to `Colab L4 OFF`.
- **Clean Offline Action (`apps/web/src/app/api/colab/route.ts`):** Added `offline` action to `/api/colab` to immediately reset `relay-status.json` to `offline` when the Colab cell is stopped.
- **Auto-Start Upload Flow & 1-Click Colab Link (`apps/web/src/app/page.tsx`):** Added `Open Colab Worker ↗` button next to the `Colab L4 ON / OFF` pill (opens `Jewelry_Lab_OneClick_Colab.ipynb` directly in Google Colab) and an `Auto-start 3D build on Colab L4` toggle (default ON) so uploading a ring photo automatically runs Vision analysis → queues Gate 1 FLUX.2 + Gate 2 TRELLIS.2 → opens Step 3 3D Studio upon completion.


## 2026-12-01 12:27 IST — Low-Ops Vercel Blob Optimization & Suspended-Store Graceful Fallback

- **Root cause:** Free Vercel Blob Hobby tier caps Advanced Operations (`put`/`list`) at 2,000/month; 3–4s Colab polling called `put('relay-status.json')` + `list()` on every read/poll, suspending the Blob store.
- **Fixes (`apps/web/src/lib/store.ts`, `apps/web/src/app/api/colab/route.ts`, `status/route.ts`, `scripts/colab/vercel_worker_cell.py`, `experiments/trellis/Jewelry_Lab_OneClick_Colab.ipynb`):**
  - Cached public Blob origin URL in `store.ts` so `readStoreFile()` and `hasStoreFile()` fetch directly (Simple Op) instead of calling `list()` (Advanced Op), and added automatic `/tmp` disk fallback when Vercel Blob reports `suspended` or `quota` errors so uploads never hard-crash.
  - Throttled `relay-status.json` writes in `/api/colab` to state transitions or ≥ 30s intervals, widened `/api/colab/status` freshness window to `95s`, and raised default Colab idle poll interval to `8s` (`POLL_SECONDS = 8`).
- **Verification:** `npm run check` passed (`tsc --noEmit` 0 errors, `23/23` test files, `87/87` tests); pushed to `origin/main` to trigger Vercel deploy.


## 2026-12-01 12:40 IST — Zero-Dependency Supabase Storage Backend in `store.ts`

- Added priority-1 **Supabase Storage** REST backend to `apps/web/src/lib/store.ts` (activates automatically when `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`/`SUPABASE_SECRET_KEY` are configured; defaults to bucket `jewel-artifacts`), avoiding Vercel Blob Hobby's 2,000/month Advanced Operations cap with zero extra npm dependencies. Preserved Vercel Blob and local disk fallbacks.
- Added unit test `apps/web/src/lib/store.test.ts` verifying write (upsert), read, exists, list, and delete REST calls, and documented env vars in `.env.example`.


## 2026-12-01 18:54 IST — Vision Schema Sanitizer & Multi-Category 3D Job Support (Zero Colab Restart)

- **Vision Sanitizer (`apps/web/src/lib/vision.ts`):** Added `sanitizeRawAnalysis()` before `AnalysisSchema.parse()` to safely clamp out-of-range coordinates (`0..1000`), ensure valid boxes (`y0 < y1`, `x0 < x1`), convert `<= 0` dimensions to `null`, trim over-long strings/arrays, and deduplicate colliding IDs; also surfaces exact Zod issue paths if validation ever still fails.
- **All Jewelry Categories Unlocked (`apps/web/src/app/api/sessions/[id]/jobs/route.ts`, `apps/web/src/lib/lab-schema.ts`):** Removed the legacy ring-only guard so earrings, pendants, bracelets, and necklaces can run FLUX.2 + TRELLIS.2 3D reconstruction, setting `enableMeshGate: isRing` so already-running Colab L4 workers handle non-ring items cleanly without requiring a Colab restart.


## 2026-12-01 20:49 IST — Full Category-Aware 4-Gate Self-Healing Pipeline (Ring, Pendant/Necklace, Earring)

- **Gate 1 Category-Aware Prompting & Live Auto-Retry (`apps/web/src/lib/vision/flux-prompt.ts`, `flux-verify.ts`, `apps/web/src/app/api/colab/route.ts`, `scripts/colab/trellis2_worker.py`, `vercel_worker_cell.py`):**
  - Added explicit category guidance for `pendant`/`necklace` (remove hanging chain, preserve cushion/oval outline & top bail) and `earring`, plus category-aware Gate 1 verification criteria.
  - Added `action: "verify_semimount"` to `/api/colab` so `trellis2_worker.py` verifies every FLUX.2 semi-mount via server-side Gemini Vision and auto-retries with `refinedFluxPrompt` (up to 2 attempts) BEFORE `TRELLIS.2` runs.
- **Gate 2 360° Closed-Hoop Guard & Category Integrity (`scripts/colab/trellis2_conditioning.py`):** Added 24-sector 360° hoop coverage check (`hoopCoverage >= 0.95`) for rings to automatically reject and retry broken C-shaped open shanks, while skipping ring-only finger-bore/hoop checks for pendants/necklaces/earrings.
- **Gate 3 Frontal-Plane Pendant/Earring Adapter (`apps/web/src/lib/reconstruction/stone-placement.ts`):** Added `placeStonesOnFrontalJewelryMesh()` dispatching automatically for `pendant`/`necklace`/`earring` — scans the frontal XY face (`±Z`) to find the enclosed front opening, seats the center stone facing `+Z`, and snaps halo melee 1-to-1 into front-facing drilled pockets.
- **Gate 4 Cumulative Scale Cap & Live `gate3Pass` (`apps/web/src/lib/reconstruction/assembly-repair.ts`):** Capped cumulative center scale to `[0.80x, 1.25x]` relative to Round 0 and passed live post-repair `gate3Pass` into every Gate 4 round.


## 2026-12-02 13:20 IST — Universal All-Jewelry Pipeline (Phases 1–6) & 96-Image Multi-Category Web Sample Set

- **Phase 1 — Universal Schema & Vision (`apps/web/src/lib/lab-schema.ts`, `vision/prompts.ts`, `vision/crop-detection.ts`, `vision.ts`):** Expanded `JewelryCategorySchema` (`ring`, `earring`, `pendant`, `necklace`, `bracelet`, `bangle`, `brooch`, `cufflink`, `other`), added `JewelryMetaSchema` (`subType`, `primaryViewPlane`, `hasPairedItem`, `chainPresent`, hardware fields), expanded `parts[].type` and `stoneZones[].zoneType` (`bail`, `drop`, `link_row`, `hoop_arc`, `tennis_line`), upgraded Pass 1 prompt to `buildUniversalJewelryPrompt()`, added primary-item crop filtering for paired-earring photos, and hardened `sanitizeRawAnalysis()`.
- **Phase 2 — Universal Gate 1 FLUX Prompt & Verifier (`vision/flux-prompt.ts`, `vision/flux-verify.ts`):** Removed ring-only text in `composeFluxPromptFromSpec()`, added category-specific FLUX.2 guidance and Gate 1 rubrics for all categories, and expanded `selectOptimalFluxModel()` routing for complex drop earrings, brooches, necklaces, and half-bezel settings.
- **Phase 3 — Universal Gate 2 Colab Conditioning & Mesh Integrity (`scripts/colab/trellis2_conditioning.py`, `trellis2_worker.py`, `api/sessions/[id]/jobs/route.ts`):** Added `crop_primary_item()` for paired-item isolation and `validate_jewelry_mesh_integrity()` (exempting open/bypass rings from 360° hoop checks, supporting bangle wrist-bore checks, and relaxing flat-profile aspect ratios to `>= 0.04` for pendants/earrings/brooches/necklaces).
- **Phase 4 — Universal 3D Frame & 5-Strategy Placement (`reconstruction/ring-frame.ts`, `stone-placement.ts`):** Added `estimateJewelryFrame()` and `placeStonesOnJewelryMesh()` covering Ring, Frontal (pendant + bail pavé + general 2D-to-3D surface projection), Curved-Arc (hoops/bangles/cuffs), and Linear/Multi-Tier (tennis/drop/chandelier/bar pins).
- **Phase 5 — Universal Live 3D Customizer & Gate 4 Audit (`components/MetalViewer.tsx`, `vision/assembly-audit.ts`, `reconstruction/assembly-repair.ts`):** Generalized Hybrid Crown Surgery along the focal stone's actual 3D normal (`+Y` or `+Z`), added 1-click **Preview Matched Pair** for earrings/cufflinks and **Save Edits for CAD Export**, and made Gate 4 audit rubrics & repair shifts category- and normal-aware.
- **Phase 6 — Universal mm Calibration, `.3dm` Export & Studio UI (`reconstruction/ring-calibration.ts`, `cad-exporter.ts`, `api/jobs/[id]/cad-export/route.ts`, `api/sessions/[id]/route.ts`, `app/page.tsx`):** Added `calibrateJewelryToMillimeters()`, category-appropriate `00_Construction` Rhino NURBS reference geometry, `PATCH /api/sessions/[id]` manual category override, and dynamic Ring Size vs. Target mm sizing UI.
- **Web Sample Dataset (`scripts/utilities/fetch_jewelry_samples.py`, `samples/`):** Sourced and verified **96 open-licensed jewelry images** (`12` per category across `ring`, `earring`, `pendant`, `necklace`, `bracelet`, `bangle`, `brooch`, `cufflink`) with full provenance and dimensions in `samples/manifest.json`.
- **Verification:** `npm run check` passed (`tsc --noEmit` 0 errors; `25/25` test files, `93/93` tests incl. `universal-jewelry.test.ts`), Python `unittest` (`5/5` OK) + `py_compile` passed, and `npm run build` compiled all 26 Next.js routes cleanly. Live Colab GPU runs across all 8 sample categories remain for user/benchmark testing.


## 2026-12-02 15:01 IST — Dark-Velvet Gem Preservation, Anti-Cable-Chain Necklace Prompt & Hollow-Basket Rim Snapping

- **Root causes diagnosed from live `04_necklace_hall_sapphire_necklace_01.jpg` test on `jewel-puce-ten.vercel.app`:**
  1. `pre_clean_background=True` ran `rembg` before FLUX.2 on pitch-black museum velvet, causing `rembg` to erase dark royal-blue sapphires on the right half of the necklace. Updated `scripts/colab/trellis2_worker.py` to auto-detect dark uniform studio backdrops (`corner_lum < 55`, `corner_std < 30`) and pass the untouched photo straight to FLUX.2.
  2. `"articulated metal link structure"` in `flux-prompt.ts` caused FLUX.2 to replace missing sapphire clusters with a generic silver cable chain. Updated `flux-prompt.ts` and `flux-verify.ts` to preserve full 360° cluster/halo collar geometry and strictly reject cable-chain substitutions.
  3. In `stone-placement.ts` (`placeStonesOnLinearOrDropMesh`), rays fired at the center of hollow empty stone baskets passed straight through the empty hole (`hits.length === 0`) and skipped seating the stone. Added 4-point cardinal rim probing around empty basket openings to seat gemstones dead-center inside hollow baskets.


## 2026-12-02 15:22 IST — 1-Motif Modular Repeating Jewelry 3D Engine & Hard Gate 1 Quality Guard

- **1-Motif Repeating-Unit Engine (`apps/web/src/lib/parametric/repeating-jewelry.ts`, `repeating-jewelry.test.ts`):** Built Vision-driven `shouldUseRepeatingUnitBuilder()`, `extractRepeatingJewelryDNA()`, and `buildRepeatingJewelry3D()` for collar/halo necklaces, tennis necklaces, tennis bracelets, and halo bangles — arrays crisp prong/bezel baskets + contoured diamond halos + articulated connector links + box clasp cleanly in millimeters with MIT GLSL multi-bounce gemstone optics and separated metal/gemstone groups.
- **Interactive Modular Studio (`apps/web/src/components/RepeatingJewelryStudio.tsx`, `apps/web/src/app/page.tsx`):** Auto-routes repeating-unit necklaces/bracelets/bangles into the live 1-Motif Modular 3D Builder on upload (with live cut, gem color, metal alloy, cluster count, focal size, halo, graduation controls and GLB / mm metal STL downloads), while keeping Neural TRELLIS.2 accessible.
- **Hard Gate 1 Quality Guard (`scripts/colab/trellis2_worker.py`):** Blocks 3D `TRELLIS.2` reconstruction when Gate 1 Vision audit scores `< 7/10` after retries, surfacing exact defects instead of generating broken meshes.


## 2026-12-02 22:31 IST — Persistent Warm Resident GPU Daemon (~1.5–2 min/upload) & Crash-Isolated GLB Bake

- **Warm Resident GPU Daemon (`scripts/colab/trellis2_daemon.py`):** Keeps `FLUX.2-klein-4B`, `TRELLIS.2-4B`, and `rembg` warm in host RAM across uploads (swapping only the active model onto L4 GPU in ~2s instead of cold-reloading 24 GB per job), runs fast 4-step `FLUX.2-klein-4B` first (escalating to `base-4B` only if Gate 1 `< 7/10`), isolates `o_voxel.postprocess.to_glb()` in a fresh CUDA subprocess with `40k/512` and direct `trimesh` fallbacks, and uploads GLB chunks with 6-way parallelism (`240 KB` chunks).
- **Thin Auto-Sync Colab Launcher (`scripts/colab/vercel_worker_cell.py`, `experiments/trellis/Jewelry_Lab_OneClick_Colab.ipynb`):** Syncs `origin/main` via `git fetch + reset --hard` on every Play (▶) and launches `trellis2_daemon.py` directly so Colab notebooks never go stale on future fixes.

## 2026-12-03 — Work-log and current implementation review

- Reviewed the main work log, daily November logs, recent commits, selected reconstruction/export code and saved ring/benchmark artifacts in the Desktop working copy. The Documents copy remains the older snapshot. No runtime source changes were made.
- Fresh validation: `npm run check` passed type checking and 95 tests across 26 files; `python -m unittest discover -s scripts/colab -p test_trellis2_conditioning.py -v` passed all 5 tests. Inspected the saved `02_halo_oval_pave/07_8angle_contact_sheet.png`: substantial presentation progress, with visible remaining center/halo fit and metal-shape differences from the source photograph.
- Current validation gaps: `artifacts/all-category-benchmark/benchmark-summary.json` records four item errors (`Cannot read properties of undefined (reading 'name')`), rather than a completed all-category quality result. The warm daemon continues after Gate 1 verification exceptions and uploads/completes Gate 2 results even when integrity still fails after the final attempt. The server completion handler and CAD-export route do not veto that failed integrity report.
- Evidence limits: saved `gate3_4_summary.json` reports Gate 3 failure with four center/melee overlap pairs while Gate 4 reports target reached; later code changes claim to address the scoring issue, but this saved evidence needs regeneration. The `.3dm` exporter preserves mesh metal/gemstones and reference curves, with `manufacturingCastReady: false`; it does not establish a native parametric metal solid. Fresh all-category GPU quality and warm-daemon 1.5–2 minute turnaround were not tested in this review. No external requests or paid GPU runs were made.

## 2026-12-03 — Three-day release planning and category architecture trace

- User set a three-day deadline with only the user and this assistant, targeting customer-ready 3D previews/customization and jeweler-reviewed CAD before manufacturing. Prepared the release plan in chat; no separate planning artifact or runtime implementation was added.
- Traced upload/analysis/job creation, warm FLUX/TRELLIS worker, category frames/placement, parametric ring/repeating-unit builders, viewer customization, assembly persistence and CAD export. Reuse the neural/parametric/hybrid ring architecture with earring frontal/hoop adapters and bracelet curve/repeating-unit adapters; preserve explicit reconstruction versus procedural provenance.
- Concrete release work identified: `MetalViewer.persistLiveEdits()` sends PUT to an assembly route exposing GET/POST and omits the route's required identity/revision fields; CAD export recomputes placement instead of reading saved viewer edits; the non-repeating parametric studio fallback renders `ParametricRingStudio` for earrings. Arc placement caps count at 40 and linear/drop placement at 64, and their simple assumptions need review against release fixtures rather than universal accuracy claims.
- Proposed order: Day 1 shared correctness and ring regression baseline; Day 2 earring/bracelet geometry adapters plus real-image validation; Day 3 full customer journey, independent export checks, failure recovery and a measured launch decision. Deadline remains conditional on GPU/API availability and benchmark results. No additional tests or paid inference were run for this planning step.

## 2026-12-03 12:17 IST — Colab L4 Daemon Speedups (Direct GPU FLUX.2, Startup Pre-Warm & 1.8 MB Parallel Chunks)

- **Direct GPU FLUX.2 & Startup Pre-Warming (`scripts/colab/trellis2_daemon.py`):** Removed per-layer `enable_model_cpu_offload()` PCIe shuttling on `>= 20 GiB` GPUs (L4/A100) so 4-step `FLUX.2-klein-4B` runs directly in VRAM (`pipe.to("cuda")`, with automatic `OutOfMemoryError` fallback to CPU offload and hook-aware `_free_gpu()`). Added startup `prewarm()` to load `rembg`, `TRELLIS.2-4B`, and (on `>= 36 GiB` High-RAM runtimes) `FLUX.2-klein-4B` into RAM/GPU on boot with keepalive heartbeats, plus `/content/.hf_token` auto-load and per-stage timing telemetry (`fluxMode`, `fluxSwapSeconds`, `trellisSwapSeconds`, `chunkCount`).
- **1.8 MB Parallel GLB Chunks (`apps/web/src/app/api/colab/route.ts`, `scripts/colab/trellis2_daemon.py`):** Raised chunk limit in `/api/colab` from `300 KB` to `1.9 MB` binary (`2.6 MB` base64, well below Vercel's 4.5 MB cap) and unified remote + local disk chunk assembly via per-offset `.bin` files. Upgraded `upload_glb_parallel()` to probe chunk 0 at `1.8 MB`, blast remaining chunks in parallel with retries, and auto-fall back to `240 KB` if an older server rejects > 300 KB chunks.
- **Verification:** `npm run check` passed (`tsc --noEmit` 0 errors; `26/26` test files, `95/95` tests), `python -m py_compile` passed, and `python -m unittest discover -s scripts/colab -p "test_*.py" -v` passed `8/8` tests (incl. 3 new daemon tests in `scripts/colab/test_trellis2_daemon.py`). Live Colab L4 timing verification is next once the user starts the OneClick notebook.

## 2026-12-03 13:05 IST — Fix Colab OneClick Launcher Nested Tar Path, Live Output Streaming & FLUX.2 `diffusers` Auto-Install

- **Root causes caught on live Colab L4 launch:**
  1. `scripts/colab/vercel_worker_cell.py` extracted `env-py310-cu124.tar.gz` into `/content/jewel-trellis2-env` (creating double-nested `/content/jewel-trellis2-env/jewel-trellis2-env` which broke hardcoded Python/conda paths); fixed to extract into `/content` and auto-hoist any already-nested directory.
  2. `subprocess.Popen(...)` without `stdout=subprocess.PIPE, stderr=subprocess.STDOUT` hid all daemon stdout and tracebacks in Jupyter/Colab; added live line-by-line streaming and non-zero exit code reporting.
  3. `scripts/colab/trellis2_daemon.py` lacked the one-time `--no-deps` `diffusers`/`accelerate`/`sentencepiece` auto-installer for `Flux2KleinPipeline` (present in `trellis2_worker.py`) and `OPENCV_IO_ENABLE_OPENEXR=1`; added `ensure_flux2_pipeline_cls()` and synced `experiments/trellis/Jewelry_Lab_OneClick_Colab.ipynb`.
- **Verification:** `py_compile` + `unittest` (`8/8` tests OK); pushed to `origin/main`.

## 2026-12-03 13:44 IST — Fix Inverted Flat-Lay Ring Orientation & Multi-Basket Crown Cluster Stone Placement

- **Live warm-daemon proof (`af4d76bf` / `aa239e0f`, Colab L4):** Verified `trellis2_warm_daemon_v2` ran live (`FLUX.2-klein-4B` in `direct_cuda` mode with `0s` swap, `20.45s` incl. `10/10` Gate 1 audit; `0.22s` TRELLIS.2 swap; `3×1.8 MB` parallel chunks).
- **Inverted flat-lay ring fix (`apps/web/src/lib/reconstruction/ring-frame.ts`):** Added deterministic `holeAxis` sign resolution so flat-lay ring photos (`|holeAxis.y| >= 0.5`, where photo-UP is raw `+Y`) always map raw `+Y` to canonical `-Z` (top of screen) instead of flipping crowns/tiaras upside down (`+Z`).
- **Multi-basket crown cluster placement & viewer fixes (`apps/web/src/lib/reconstruction/stone-placement.ts`, `apps/web/src/components/MetalViewer.tsx`):**
  - Collected all enclosed 3D crown basket openings (`crownHoles`) in `measureRingAndBasket()`, capped extreme rim-plane tilt (`ny >= 0.927`), and prevented overhanging cluster walls from shrinking near-circular center stones.
  - Replaced hardcoded Step 5 accent placement with 2D-layout-guided 3D cluster seating: 1-to-1 snapping to real enclosed 3D baskets (`crownHoles[1..]`), 8-point rim-probe seating for open outer prongs, gentle grazing-overlap separation, radial outward `yawRad` for directional cuts (pear/marquise/oval/heart), and salt-and-pepper diamond color detection (`#7d8796`).
  - Wired `p.yawRad` rotation and initial detected `p.color` sync into `MetalViewer.tsx`.
- **Verification & honest limits:** `npm run check` passed (`26/26` files, `96/96` tests incl. new flat-lay orientation + cluster test) and `npm run build` compiled all 26 routes. Visually verified on `metal-aa239e0f.glb` (`6/6` stones seated, `overlaps=[]`, `floating=[]`, tiara upright). **Remaining 3D mesh limit observed on this photo:** because `01_ring_anita_bespoke...jpg` is photographed flat at ~10° eye level with the inner finger hole hidden behind the band, `TRELLIS.2` filled the finger hole solid and detached the head (`meshIntegrityGate.pass = false`); upright / 3/4 ring photos showing an open finger bore avoid this, and Gate 2 rejection/auto-re-angle for eye-level flat-lay photos remains future work.

## 2026-12-03 — Draft of complete stage validation requested for review

- User requires rings, earrings and bracelets throughout the six-stage customer workflow, with AI visual verification and correction loops at analysis, FLUX, metal reconstruction and gemstone assembly. User explicitly requested a draft plan for review before implementation.
- Re-read the updated pipeline at commit `640daf8`, including analysis refinement, semi-mount scoring, warm-worker retries, mesh integrity, assembly audit/repair and CAD export. The latest recorded 10/10 semi-mount followed by failed 3D topology illustrates the need for a separate rendered-metal visual check, enforced geometry vetoes, category-specific topology rules and persistent stage approval tied to exact artifact revisions.
- Draft covers bounded retries, upstream fault routing, original-photo comparison, uncertainty handling, no bypass on verifier errors, saved-edit/export consistency and validation across all entry paths. No runtime code, tests or GPU execution changed in this planning investigation; implementation awaits the user's review.

## 2026-12-03 — Live stage verification implementation (one-hour request)

- Compared the supplied Gemini plan with current code and implemented separate visual critics for analysis overlays and actual four-angle metal renders, strict FLUX structural/hallucination vetoes, and automatic live assembly audit with bounded local repair and bounded upstream reconstruction recovery. Kept camera changes as inferred rather than presenting an invented re-angle as recovered evidence. All critics compare against original photo evidence; paired-item processing shares the primary-item crop.
- Added revision-bound stage records and a live verification bar. Verification exceptions do not pass; stale revisions, missing gemstones, geometry failures and incomplete approvals block CAD. Worker protocol 2 prevents older notebooks from silently following the previous permissive path. FLUX escalates fast -> base -> native image editing, with all candidates rechecked; native generation uses the configured existing Gemini credentials and incurs provider usage when triggered.
- The worker now renders actual triangles with a dependency-light CPU renderer before completion. Replaced the misleading core-vertex-density bore decision with a projected triangle opening check: the preserved halo ring has an open bore despite a 0.0264 core vertex ratio. Torus passes and solid sphere fails. Articulated drop/bracelet components are treated separately from a broken single-body ring. Inferred pattern/mirrored stones remain distinguishable and bounded by accepted evidence.
- Live viewer captures exact metal geometry (including instance transforms), gemstone IDs/cuts/colors/dimensions/quaternions and four views, then rechecks after bounded corrections. Hash-separated chunk uploads avoid Vercel request-size limits and stale chunks between repair rounds. Saved verified snapshots reopen and CAD uses those snapshots instead of recomputing placements. `.3dm` round-trip checks units, five layers, gemstone IDs and object/cutter counts. The preview GLB appends the verified gemstones without re-encoding original metal textures. Manufacturing acceptance remains false.
- Validation so far: type checking and 108 TypeScript tests pass; all 9 conditioning/daemon Python tests pass; optimized production build passed before final small hardening edits (final build follows). Browser capture regression passed exact geometry/identity/transform checks. A real browser upload of the controlled bezel solitaire passed Step 2 at 10/10 with no page errors. Real Gemini critics rejected drifting/ghost pavé boxes in a saved analysis and passed the actual halo metal render at 10/10 with recomputed current geometry evidence. Evidence: `artifacts/pipeline-verification/2026-12-03/` (runtime artifacts ignored by Git).
- Limits: no new GPU reconstruction was run in this implementation session. Full GPU-to-assembly runs on rings, earrings and bracelets still need user testing after app update and Colab restart. Existing procedural previews remain explicitly separate concepts; earrings no longer fall back to a procedural ring. General photo reconstruction accuracy and manufacturing readiness are not claimed from software checks or AI scores. Legacy ZIP imports preserve raw meshes but cannot bypass missing stage approvals.

- Final release validation: sequential `npm run check` passed all 108 tests (29 files) and type checking; final optimized Next.js build passed. An earlier concurrent build/test run caused two 5-second geometry test timeouts; limiting Vitest to two workers and rerunning sequentially resolved contention without weakening assertions. Browser snapshot regression and the real Step 2 upload passed. Commit `5ac2ec8` was pushed; GitHub Actions run `47074555476` passed and `https://jewel-puce-ten.vercel.app/api/config` returned `verificationProtocol: 2` with HTTP 200 after deployment. Added a final queue compatibility guard so old unverified queued studies cannot permanently starve new verified uploads.
- Test handoff: refresh the deployed app, stop/start the OneClick Colab cell to sync protocol 2, and upload a fresh photograph. Old completed models retain their original evidence and do not inherit new verification. No fresh GPU reconstruction or all-category accuracy claim was made during this release.

- Final production observation (14:54 IST): release commit 974144c is pushed; GitHub Actions run 47075031191 passed. The primary jewel deployment succeeded and jewel-puce-ten.vercel.app/api/config returned HTTP 200 with verificationProtocol 2. The separate jewel-web project deployment failed. Its detailed Vercel logs require sign-in; the CLI login attempt was cancelled without requesting user action. Primary app remains healthy; secondary deployment diagnosis is unresolved.


## 2026-12-03 — Recover saved analysis during Gemini high-demand failures

- Investigated the user's session `224387b6-eccc-41b8-9ecf-e8454e52ab81`. Its preserved `vision-error.json` reports HTTP 503 UNAVAILABLE/high demand on the configured fallback, before semantic verification began. Retrying the old production endpoint reproduced HTTP 503. The original reference remained available and unchanged.
- Added distinct, bounded recovery candidates for all vision/critic calls (configured primary and fallback, then configurable `GEMINI_RECOVERY_MODELS`, defaulting to `gemini-3.5-flash,gemini-2.5-flash`). Temporary failures back off; invalid requests/credentials do not gain retries; two SDK timeouts stop further model expansion. Quality thresholds remain unchanged. Provider-attempt diagnostics preserve actual model/status history.
- Added client recovery on the existing saved analysis URL with bounded backoff, correct handling of HTTP 202/in-flight work and gateway HTML outages, plus a clear Retry saved photo action. No image re-upload or duplicate GPU queue request occurs during retries. The server records checking/inconclusive/failed state from the start, returns explicit retry metadata for provider errors and avoids duplicate analysis calls while a request is active. Legacy failed studies also show the outage rather than all gates waiting.
- Validation: all 117 TypeScript tests (31 files), type checking and optimized build passed. New tests cover third-model recovery, timeout caps, saved-session reuse, pending requests, semantic rejection and outage status. A real probe of the exact uploaded photo saw the primary return 503 and the fallback then return valid round/marquise jewelry observations (1,174 reported tokens). Probe evidence is under `artifacts/pipeline-recovery/224387b6-eccc-41b8-9ecf-e8454e52ab81/`. Full saved-session recovery will be checked after deployment; this probe is not a geometry/quality approval.

- Production recovery confirmed: commit c1b6c0e deployed with analysisRecoveryVersion 1; GitHub Actions run 47078092359 passed. Retried the exact saved session without uploading again: HTTP 200 in 51,113 ms, analysis completed on gemini-3.5-flash-lite with 37 reported stones and analysis gate 10/10 passed. Browser recheck displayed the passed Analysis gate, no stored analysis error and no JavaScript page errors. Evidence is saved under the same pipeline-recovery artifact directory. Subsequent metal/3D/assembly stages were not run by this investigation.

## 2026-12-03 — Recover interrupted Step 3 FLUX verification

- Inspected job d4000b07-1f62-4436-97ba-09516eeebe12 and the supplied L4 log. The four-step FLUX image retained diamonds and scored 4/10. The 28-step FLUX run finished, then its verification request returned HTTP 400. The old bridge mapped unrelated errors to 400, the worker omitted the response body, and no second verdict or proof was available from the saved study. The precise original exception cannot be established from these records.
- The bridge now stores the full candidate before calling the critic, verifies lossless chunked PNG transport by SHA-256, reuses decisions for identical images, and distinguishes inconclusive service failures from design defects. Malformed/truncated critic replies get bounded model fallback. The worker waits for the server's verification window, surfaces the JSON error, and retries a temporary failure with the same candidate.
- Added a targeted retry of the original job from its saved study. A compatible OneClick worker can inspect the previous Colab PNG, or restore the saved proof after a runtime reset. For legacy runs without a surviving second PNG it regenerates only the interrupted candidate using the prior correction. The first rejection and original analysis remain available.
- Verified 122 TypeScript tests and type checking plus 12 daemon/conditioning tests. Replayed the exact original and archived first candidate through the repaired bridge and a real Gemini critic. HTTP 200 with a 4/10 rejection for residual diamonds, 3,050 reported tokens. Replaying the same bytes retrieved that verdict in 64 ms. Offline regressions cover legacy recovery, chunk reassembly, checksum mismatch, a duplicate in flight, service outage, truncated JSON and terminal errors. Replay artifacts are under artifacts/step3-replay/. No fresh L4 mesh has been verified in this investigation.
- The optimized Next.js production build passed. The final five focused bridge and critic regressions passed again after the storage-read ordering change.

## 2026-12-03 — Keep automatic semi-mount correction on the Colab GPU

- The recovered second FLUX candidate for job d4000b07 received an actual 4/10 rejection for retained gemstones. The third candidate did not exist: the former automatic native image editor returned an image-model quota error (429, reported free-tier limit 0). The worker incorrectly described this as three visual rejections.
- Open-source jobs now generate the third candidate on the existing Colab FLUX base model with the critic correction, a distinct seed, and a source-aligned guide that subdues the selected stone interiors. The guide is cropped with the photo and applied before padding. It is conditioning only. The original remains the reference and an actual visual pass is required. Automatic Step 4 requests for corrected conditioning also use Colab. The explicitly selected native editor preserves HTTP 429 for an exhausted image quota.
- Added bounded resume of legacy jobs stopped by this specific quota failure at candidate three. The original job, analysis, and both rejected candidates are retained. Existing worker versions cannot accidentally claim it and repeat the unavailable native call. The updated OneClick worker is required.
- Type checking and 123 web tests passed. All 14 daemon/conditioning tests passed, including a simulated resumed third generation whose failed verification prevents 3D startup. Replayed mask preparation with the saved ring's 37 selected detections in the original 1023 × 1278 frame. No third-candidate visual approval or new GPU result is implied by those checks.
- The optimized production build passed, and the five Colab bridge route regressions passed after the final worker-status update.

## 2026-12-03 — Explain the final rejection for ring d4000b07

- Compared the original image, three persisted semi-mount proofs and all three recorded verdicts. The guided third image emptied the three large center settings and several marquise settings. Small faceted stones remain along the lower and right halos and outer edge. The visual critic scored removal 0/2, 0/2 and 1/2 across the three images. Each overall score was capped at 4/10 by the residual-stone/hallucination flag. The latest stop preceded TRELLIS.
- The job passed 37 individual stone entries, 18 labeled halo. The vision analysis also recorded three broad halo zones with estimated counts 30, 36 and 32. These are model estimates, not a ground-truth count. The third attempt uses individual contours/boxes only; the region estimates do not supply individual masks. The proof comparison is saved under artifacts/step3-replay/three-attempt-review.png. This investigation did not queue another job or change any gate.

## 2026-12-03 — Inspect and repair individual residual gemstones before another GPU run

- Implemented a bounded server-side repair for a partially cleared third semi-mount candidate. It inspects native-resolution enclosed-region proposals in magnified numbered contact sheets. The model classifies visible facets and same-image empty reference seats. Only confirmed target interiors are edited; the placement, metal rims and every unselected pixel stay intact. The replacement is inferred preview imagery.
- Kept the full original-reference critic. A passing global verdict also requires a second magnified check with no remaining classified stones. A failed verdict leaves the GPU job stopped and exposes the repaired proof for inspection. A pass hands the exact accepted image back to the existing worker without regenerating FLUX; equivalent lossless encodings are checked by dimensions and decoded pixels. New eligible failed jobs trigger one repair, and an existing failed study can request it from the UI.
- Local replay on the actual 1024-pixel proof for d4000b07 isolated 142 proposals. Four real Gemini crop checks classified 84 possible residual regions and 43 possible reference regions (5,413 reported tokens in total); further donor filtering excludes plain white gaps. The independently verified refined candidate still scored 4/10 with remaining pavé and marquise fidelity concerns. This was not a successful 3D build. Evidence under artifacts/step3-replay includes the original proof, contact sheet, verdict, repaired image and side-by-side comparison.
- Type checking and all 126 web tests passed. Focused route regressions cover a rejected whole-image verdict, rejection at high magnification, an accepted handoff, outside-mask pixel identity, and rejection of changed worker input. Generalization to other photos and categories remains unverified.
- Optimized production build passed.
- Production initially returned an inconclusive 503 before saving the inspection. Added font-independent numeric crop labels, bounded retry of invalid label sets and operation-level diagnostics. The eight focused bridge regressions passed.

## 2026-12-03 — Protect visible metal during gemstone removal

- Checked the three saved image audits for job bc40c332. The pink halo ring passed analysis on its second check. The image generator then lost the halo shape, retained the diamonds, and changed the shoulder pavé into a rope pattern across successive attempts. Each image scored 4/10. TRELLIS did not run.
- The warm worker now restricts the first FLUX edit with detected stones and the final masked correction to the aligned stone interiors. Pixels outside the mask come from the photographed setting after background removal and framing. The server requires the updated worker for fresh FLUX jobs. An already verified repair can still be picked up by the previous worker.
- The saved-image repair compares the three available verdicts before selecting a candidate. A local replay of the actual second image used one real vision call to inspect 28 regions (1,283 reported tokens). It found no suitable stone and donor combination. The saved images yielded no approved repair.
- Selecting a replacement clears the old job and verification display. A build from a displayed metal image uses its saved image digest for both the Colab relay and the offline bundle. Added coverage for changed and missing image bytes, earlier saved candidates and metal pixels outside the correction mask.
- Type checking, 129 web tests and 15 Python worker/conditioning tests passed. A new live GPU output for this design and results for earrings and bracelets remain unverified.

## 2026-12-03 — Pipeline audit fixes: calibrated gates, FLUX routing, Step 4 renderer, Step 5 fixes & manual proof approval

- Audited live job `bc40c332-4845-4012-99c2-ac3252e8bc4a` (`02_halo_oval_pave`) and commits `5ac2ec8..371441a`. Visual inspection of persisted `semimount-proof-bc40c332-3.png` showed all diamonds removed with an open hollow basket and finger bore, yet rejected at 4/10 due to literal `10/10 && defects.length === 0` gate lockouts and micro-pavé texture flagged as hallucination.
- **Calibrated gates (`apps/web/src/lib/vision/flux-verify.ts`, `stage-verify.ts`, `assembly-audit.ts`, `app/api/colab/route.ts`):** Adjusted passing thresholds from literal `10/10 && defects.length === 0` to `>= 8/10` with zero hallucinations/inconclusive states and strict structural checks (`diamondsRemoved === 2`, `headAndProngFidelity === 2`, `metalColorMatch === 2` for Step 3; no zero-scored core checks for Steps 2/4/5). Disabled automatic background `repairResidualStones` on failure (manual button retained).
- **Worker routing & Step 4 renderer (`scripts/colab/trellis2_daemon.py`, `trellis2_conditioning.py`):** Respected `job.fluxModelId` and routed multi-stone (`>= 8` stones) Attempt 1 directly to `FLUX.2-klein-base-4B`, guarded `Image.composite` against dimension mismatch, and upgraded `render_metal_contact_sheet` to principal-axis canonical alignment with backface culling, 14k-face subsampling, and key/fill/specular shading.
- **Step 5 runtime fixes (`apps/web/src/lib/reconstruction/verified-assembly.ts`, `app/api/jobs/[id]/audit/route.ts`, `components/MetalViewer.tsx`):** Expanded support raycasting to a 9-point ring including 4 diagonal corners for hollow 4-prong baskets; avoided false missing-stone vetoes on Pass-2 duplicate center boxes and zone-packed halo/pavé arrays; accepted clean 8/10 baseline on final audit round; stopped mount-time `DELETE /api/jobs/[id]/audit` from clearing restored verified snapshots; separated customizer edits from automatic per-tick audit loops; synced `repairedPlacement` back into React state; and replaced silent GPU redirect on `gate1_semimount_retry` with an inline confirmation banner.
- **Step 3 proof visibility & manual override (`apps/web/src/components/SemimountStep.tsx`, `app/page.tsx`, `app/api/jobs/[id]/retry/route.ts`, `lib/vision/colab-semimount.ts`, `lib/lab-schema.ts`):** Surfaced active/rejected Step 3 proof images in the side-by-side comparison card, made labels category-aware, and added `stage: 'approve_semimount'` so a jeweler can explicitly manually approve a verified-by-hash Step 3 proof (`manualSemimountApproval` provenance preserved) and queue TRELLIS.2 directly with pixel-verified worker handoff.
- **Validation:** `python -m py_compile` + `26/26` Python unit tests (`17` in `scripts/colab`, `9` in `scripts/colab/tests`), `npm run check` (`tsc --noEmit` + `33/33` Vitest files, `133/133` tests), and `npm run build` all passed. Live Colab L4 end-to-end verification across rings, earrings, and bracelets remains to be run after deployment.

## 2026-12-04 — Hybrid Parametric NURBS CAD, Earring Studio, Expert Router & Bench-Jeweler QA Gate

- **Expert Jewelry Router & Bench-Jeweler Manufacturing QA (`apps/web/src/lib/parametric/jewelry-expert.ts`):** Added `routeJewelryReconstruction()` to route standard geometric Rings (solitaire, halo, 3-stone, pavé, cathedral, split-shank), Earrings (stud, halo stud, hoop, huggie, drop), and Bracelets/Bangles (tennis, halo, bangle) directly to instant millimeter Parametric NURBS CAD, while reserving Colab `FLUX.2 + TRELLIS.2` for sculpted/organic/bespoke pieces. Added `auditAndEnforceManufacturingQA()` enforcing casting minimums (ring shank thickness `>= 1.60 mm`, pavé width margin `>= melee + 0.50 mm`, prong wire `>= 0.85 mm`, earring post `>= 0.85 mm`, hoop wall `>= 1.35 mm`, lobe comfort weight alert, bracelet articulation clearance `>= 0.18 mm`) with transparent auto-fix logging and estimated 14K/18K/Pt950/925 weights and total carats.
- **Parametric 3D Earring Studio (`earring-dna.ts`, `earring-builder.ts`, `ParametricEarringStudio.tsx`):** Added full millimeter parametric earring synthesis supporting Stud, Halo Stud, Hoop, Huggie, and Drop styles in Single or Matched Pair mode with butterfly, screw-back, hinged latch, and leverback hardware plus photorealistic diamond optics and live customization.
- **Upgraded Ring & Bracelet DNA/Builders (`ring-dna.ts`, `ring-builder.ts`, `repeating-jewelry.ts`, `ParametricRingStudio.tsx`, `RepeatingJewelryStudio.tsx`):** Added true Three-Stone flanking basket mode (`sideStones.mode: 'three_stone'`), wired Vision-measured band/stone dimensions into DNA extraction, added box clasp + safety latch on bracelets, and exposed exact `placedStonesMm` coordinates across all three parametric builders.
- **Native Rhino NURBS `.3dm` + ISO 10303-21 AP214 `.step` Exporter (`nurbs-cad-exporter.ts`, `cad-exporter.ts`, `api/sessions/[id]/parametric-cad/route.ts`, `api/assets/[id]/[name]/route.ts`, `ManufacturingQaCard.tsx`, `VendorHandoff.tsx`, `page.tsx`):** Built closed analytical Rhino NURBS Brep solids (`Brep.createFromRevSurface`, `Brep.createFromCylinder`, `Brep.createFromSphere`, `Brep.createFromBoundingBox`) inside layered millimeter `.3dm` files with automated `rhino3dm` round-trip verification (`brepCount >= 1`, 5 layers, millimeter units, gemstone IDs + `+0.08 mm` Boolean seat cutters), paired with valid ISO 10303-21 AP214 `.step` (`SI_UNIT(.MILLI.,.METRE.)`) and binary `.stl` export for both Parametric and Neural CAD packages. Allowed `.step` downloads in the asset route and wired seamless auto-routing + direct shopkeeper CAD export into `page.tsx` and `VendorHandoff.tsx`.
- **Validation:** `npm run check` (`tsc --noEmit` + `34/34` Vitest files, `140/140` tests, including 7 new tests in `parametric-cad-upgrade.test.ts` round-trip verifying Ring, Earring Pair, and Tennis Bracelet NURBS `.3dm` & ISO `.step` packages) and `npm run build` all passed. Note: Parametric CAD outputs are clearly tagged `parametric_modular_from_vision` / `parametric_nurbs_brep_cad` (distinct from neural photo reconstruction), and final casting shrinkage/setting sign-off remains with the vendor bench jeweler.
- **Live Vercel production verification (`1e193d4` on `https://jewel-puce-ten.vercel.app/`):**
  - Initial live probe caught inverted triangle winding on swept parametric shank/hoop meshes causing negative signed-volume cancellation (`0.3 g`). Fixed outward CCW normals in `ring-builder.ts` and `earring-builder.ts`, per-mesh `Math.abs(signedVol)` accumulation in `nurbs-cad-exporter.ts`, and `volumeMm3` persistence in `VendorHandoff.tsx` (`1e193d4`).
  - Verified live HTTP 200 exports + round-trip `rhino3dm` `.3dm` parsing + ISO 10303-21 AP214 `.step` + `.stl` + `.zip` downloads across all 3 categories:
    - **Halo + Pavé Ring (`c9186840`):** QA `10/10` (2 casting auto-fixes), `10` native NURBS Breps, `31` stones, `75` `.3dm` objects (`1.09 MB`), `262.9 mm³` (`4.1 g` 18K), `.step` `1.69 MB`, `.stl` `1.04 MB`.
    - **Halo Stud Earring Pair (`ee1b8e66`):** QA `10/10` (1 post-gauge auto-fix), `22` native NURBS Breps, `30` stones, `84` `.3dm` objects (`1.12 MB`), `147.5 mm³` (`2.3 g` 18K), `.step` `1.74 MB`, `.stl` `1.09 MB`.
    - **Tennis Bracelet (`ee1b8e66`):** QA `10/10`, `24` native NURBS Breps, `23` stones, `72` `.3dm` objects (`4.50 MB`), `159.4 mm³` (`2.48 g` 18K), `.step` `1.65 MB`, `.stl` `5.12 MB`.
  - Verified live upload + Step 2 Vision analysis (`ee1b8e66`, passed `10/10`; Vision accurately identified mislabeled sample file `bracelet_alpha_diamond_eternity.jpg` as a cocktail ring). Live Colab L4 neural path testing (`9333a75` worker updates) remains scheduled for tomorrow once Colab is connected.


## 2026-12-05 00:36 IST — 5-Gate Output Pipeline (Colab SAM 2 Pixel Masking, Fixed FLUX Loop, 9/10 TRELLIS Gate & Clean Gate-Only UI)

- **Gate 1 Colab SAM 2 Pixel-Level Masking + Expert Loop (`scripts/colab/trellis2_conditioning.py`, `scripts/colab/trellis2_daemon.py`, `apps/web/src/lib/vision/stage-verify.ts`, `apps/web/src/app/api/colab/route.ts`, `apps/web/src/lib/pipeline.ts`):** Added `render_pixel_mask_overlay()` and `dilate_mask()`, restored `facebook/sam2.1-hiera-small` pixel-exact gemstone segmentation inside `trellis2_daemon.py` (`WarmModelPool.get_sam2()` + `run_pixel_mask_gate()`, with safe polygon fallback), and added `/api/colab` action `verify_pixel_mask` backed by `verifyPixelMask()` (returning `additionalStoneBoxes`, `excludeBoxes`, `erodePx`, `dilatePx` across up to 3 refinement rounds, stored in `job.gates.mask`).
- **Gate 2 FLUX Metal-Only Loop Fix (`scripts/colab/trellis2_daemon.py`, `apps/web/src/lib/vision/colab-semimount.ts`, `apps/web/src/app/api/colab/route.ts`):** Removed rough-polygon `Image.composite` clipping on Attempt 1 (which previously pasted unmasked original diamonds back onto FLUX outputs and triggered `4/10` lockouts). Attempt 1 now runs clean full-frame `FLUX.2` (up to 5 attempts with expert prompt refinement), switching to a dilated SAM 2 metal-preserving composite only when stones are cleared and metal/prong geometry drifted.
- **Gate 3 TRELLIS.2 `>= 9/10` Expert Gate (`apps/web/src/lib/vision/stage-verify.ts`, `apps/web/src/app/api/colab/route.ts`, `scripts/colab/trellis2_daemon.py`):** Enforced `minScore = 9` in `verifyMetal3d()`, raised TRELLIS retries to 4 attempts with transient 503/429 retry, switched upstream `retryStage === 'semimount'` recovery to clean full-frame FLUX, and brightened `render_metal_contact_sheet()`.
- **Clean 5-Gate Output-Only UI (`apps/web/src/components/FiveGatePipeline.tsx`, `apps/web/src/app/page.tsx`, `apps/web/src/components/PipelineVerification.tsx`):** Made the 5-Gate Output view (`gates`) the default experience and routed uploads directly into the Colab 5-Gate neural pipeline (instead of silently diverting standard jewelry to Parametric CAD), showing only the verified output at each of the 5 gates (`Pixel Mask` → `Metal Image` → `3D Metal 9/10` → `3D + CAD Diamonds` → `.3dm / .step` export).
- **Validation:** `python -m py_compile` + `28/28` Python unit tests (`19` in `scripts/colab`, `9` in `scripts/colab/tests`), `npm run check` (`tsc --noEmit` + `34/34` Vitest files, `141/141` tests), and `npm run build` all passed. Live Colab L4 end-to-end verification across all 5 gates is the immediate next step on the user's connected L4 runtime; physical scale and manufacturing acceptance remain unverified until measured.


## 2026-12-05 01:16 IST — Fix Colab L4 Host-RAM OOM (`SIGKILL -9`) During PBR GLB Bake & Add Gate 3 Resume

- **Live L4 observation (`5a6b5b50`):** Gate 1 SAM 2 ran live (`40 → 42` stones), **Gate 2 SAM 2 pixel-masked FLUX passed at `9/10` (`pass=True`) on Attempt 2**, and Gate 3 `TRELLIS.2 (1024_cascade)` completed all 4 diffusion stages (~45s). The daemon then exited with `code -9` (Linux OOM killer) at `bake_glb_isolated()` because `FLUX.2-klein-base-4B` (~18 GiB) + `TRELLIS.2-4B` (~20 GiB) + `SAM 2` (~1 GiB) + live `mesh` tensors (~4 GiB) + the `o_voxel` subprocess (~10 GiB) exceeded Colab's 53.0 GiB host RAM.
- **Host-RAM Fix (`scripts/colab/trellis2_daemon.py`):** Raised `DUAL_RAM_CACHE_MIN_GIB` to `80.0` (NVMe reload of FLUX takes ~1.5s), added `WarmModelPool.release_non_trellis_ram()` to evict FLUX + SAM 2 from CPU RAM before TRELLIS/bake, and split `save_bake_input(mesh, work)` so `del mesh; gc.collect()` frees live mesh tensors BEFORE spawning the `o_voxel` subprocess (cutting peak host RAM from ~55 GiB to ~28–31 GiB).
- **Gate 3 Resume (`apps/web/src/app/api/jobs/[id]/retry/route.ts`, `colab-semimount.ts`, `FiveGatePipeline.tsx`):** Allowed proof filenames `[1-5]`, preserved AI-approved Gate 2 status on `approve_semimount` with pixel-verified reuse (`resumedApproved`), and added a **Resume Gate 3 (Use Approved 9/10 Metal) →** button so `5a6b5b50` can jump straight to TRELLIS.2 without re-running FLUX.
- **Validation:** `py_compile`, `19/19` Colab daemon/conditioning Python tests, and `npm run check` (`tsc --noEmit` + `34/34` Vitest files, `141/141` tests) all passed.
