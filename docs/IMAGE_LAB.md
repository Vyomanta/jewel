# Jewelry image lab

Implemented and tested on 2026-11-18. This is an image-study and metal-reconstruction experiment, not the complete PRD pipeline.

## Start

From the repository root, run `npm ci` then `npm run dev`. Open http://127.0.0.1:3100. The configured developer machine already has the server-side Gemini key in ignored `apps/web/.env.local`. On another machine, create that file with `GEMINI_API_KEY` and an account-accessible image/structured-output `GEMINI_MODEL`. Never put these values in client variables or Colab. The successful account-specific test used `gemini-3.5-flash`; model availability can change.

1. Upload a JPEG, PNG or WebP photograph. Optionally enter a **known inner ring diameter**, not gemstone diameter. Leave it blank if unknown.
2. Click **Create image study**. Review component contours, architectural curves, the gemstone list, cut estimates and confidence. Without a known dimension, physical sizes stay unknown and image sizes are shown in pixels.
3. Open **Multi-view & wireframe** and generate the views. All four metal-only images come from one procedural Three.js proxy. They describe an inferred template, not recovered hidden geometry. The first proxy supports a simple center mounting; it does not reconstruct pavé settings or every decorative detail.
4. In **Metal 3D**, inspect the gemstone-removal masks. Shrink a mask or uncheck an uncertain stone to protect supporting metal. Start with **Metal-only photograph**; proxy-view stochastic and multidiffusion are experimental alternatives. Confirm the review checkbox, then queue the reconstruction and download its test ZIP.
5. Open the downloadable **Colab notebook**, select T4, run setup if needed, then run the final cell and choose the test ZIP. Use the same new Google account containing `RoyalBrilliance_VisionToCAD`. The setup reuses the previously saved, pinned environment scripts in that Drive folder. It is not a fresh-account installer without those files. Colab downloads a fresh result ZIP when the test finishes.
6. Import that result ZIP into the same app session. Inspect the metal, adjust Silver/Gold/Rose, lighting, exposure and roughness, then download the styled GLB or untouched mesh. Keep the session URL to resume it.

Normal file transfer is the default because Chrome blocked direct Colab-to-loopback requests, including after Local network access was allowed. No additional permission is necessary for the default workflow. The optional direct bridge is not verified operational in this browser. The GPU runs one requested test and stops; the laptop hosts the interface. Closing or resetting Colab can lose its ephemeral environment, requiring setup again.

Image analysis retries once after a temporary provider outage. If `GEMINI_FALLBACK_MODEL` is configured, this retry uses the alternate model; otherwise it retries the primary. The developer account's `gemini-3.5-flash-lite` fallback passed a full real image-study request, including all three diagrams and four proxy renders. The actual selected model is recorded per study. Both models can still be unavailable; the original image remains saved and the study can be retried without re-uploading. Do not repeatedly submit the same image in new sessions while a study is running.

## What was actually verified

Real account-backed Gemini analysis of the preserved solitaire photograph succeeded, detecting one round center stone and two structural regions. Actual browser WebGL generated front/side/top/rear proxy images and wireframe. The exact downloaded test bundle was transferred to the connected T4 through the authorized notebook MCP, processed by the same file-runner/worker, downloaded and imported through the app UI. The manual file-picker interaction itself was not automated in this verification.

| Fresh photo-based test | Observed result |
| --- | --- |
| Official TRELLIS source | `193e0502b5cb3eb5997ec457d5340e95d09b158e` |
| Checkpoint revision | `25e0d31ffbebe4b5a97464dd851910efc3002d96` |
| Runtime | Tesla T4, Python 3.10, torch 2.4.0+cu118, xFormers |
| Loading / inference | 60.18 s / 16.18 s, measured separately |
| Peak allocated / reserved GPU memory | 9.99 / 12.04 GiB |
| Mesh | 174,644 vertices; 349,292 faces; 2 components; reported watertight |
| Browser | Actual GLB loaded; Gold and Dramatic controls exercised; no observed page errors or mobile overflow |
| Export | Styled GLB parsed with metallic material and `KHR_lights_punctual`; duplicate result import rejected |

The resulting ring has an open main aperture, rough mounting geometry and a detached ring-like mounting component. This is a successful technical transfer/render test with visible geometry defects. Watertightness does not imply correct topology or a usable setting. There is no known physical scale in this test. The earlier A/B/C experiment and both multi-image modes are documented separately in [TRELLIS experiment results](TRELLIS_EXPERIMENT_RESULTS.md).

Local verification artifacts are ignored under `artifacts/web-lab-verification/`; original photos, raw vision responses, analysis, blueprint, proxy, views, job report and untouched model are preserved per session under `artifacts/web-lab/`. New-account Drive retains the fresh GPU output under `RoyalBrilliance_VisionToCAD/lab-tests/18afe5bc-4b24-429b-b336-5199c3136529/`.

## API and implementation boundaries

### Cut and contour review

The gemstone diagram now shows a cut-specific idealized outline alongside a crop of the actual photographed stone. It does not reconstruct internal facet edges. Under **Review gemstone shapes and removal outlines**, select a stone, correct its cut and drag the outline handles around visible gemstone pixels, excluding overlapping prongs. **Save reviewed gemstones** updates the study and pixel bounds, archives prior evidence, invalidates the previous analysis revision's proxy views and regenerates them. Cancel an active queued/running reconstruction before editing. There is no claim that an AI confidence score establishes a perfect classification.

Use **View four metal views & mesh diagram** to inspect front/side/top/rear shaded renders plus a separate wireframe. **Regenerate metal views from current study** updates older sessions without a provider call. The proxy supports one center and two shoulder mounting allowances with cut-specific outlines. Their side placement, depth, dimensions without calibration and hidden support remain inferred. Unsupported stone IDs are shown explicitly. A three-stone proxy is still an approximate template and does not establish a faithful reconstruction of the whole photograph. Use the reviewed metal-only photograph as the first TRELLIS input; the earlier multi-view quality limitations remain applicable. A diagram does not supply missing physical observations.

New local endpoints: `POST /api/sessions/:id/diagrams` refreshes evidence diagrams; `POST /api/sessions/:id/stones` saves revision-checked user cut/contour corrections. The original image and raw model response remain preserved. No segmentation model, generative multi-view model or new GPU inference was added by this update.

`apps/web/src/lib/vision.ts` owns server-only Gemini calls and bounded structured-output validation; `diagrams.ts` owns overlays/masks; `proxy.ts` builds one inferred browser proxy; `MetalViewer.tsx` renders and exports the mesh. Existing shared Zod blueprint contracts remain authoritative; unresolved 3D stone positions stay null. Application API routes implement sessions/upload, analysis, proxy-view persistence, jobs, test bundles, result import, protected artifact names and the downloadable Colab notebook. `scripts/colab/trellis_worker.py` alone owns GPU inference; `file_runner.py` owns one upload/run/download cycle.

Upload limits are 10 MiB and 25 megapixels; source bytes are preserved and a normalized working PNG is generated. Input/result identity uses session, analysis/proxy revision, lease and SHA-256 checks. A failure never substitutes a previous mesh. This is a loopback-only, single-user local prototype; it has no authentication, production job service or automatic retention cleanup. Remove unwanted local session artifacts deliberately when no longer needed. Do not expose this development server publicly.

Lighting presets affect presentation, not recovered metal shape. Styled GLB includes directional lights and material parameters; viewer environment/exposure settings are saved separately as a lighting JSON preset. The external viewer's lighting/color management can differ.

## Verification commands and remaining work

`npm run check` runs strict TypeScript and 11 Vitest tests. `npm run build` checks the production build. `node tests/browser/lab-smoke.mjs` runs a real Gemini study and queues a test; it consumes configured API quota and needs the preserved benchmark fixture. `node tests/browser/lab-result.mjs` verifies the associated real result, lighting, export and duplicate-import rejection. Browser verification is not mocked and is not a default CI check.

Not implemented: SAM/DINO integration, reliable tiny-stone segmentation, image-derived camera/3D registration, separate procedural diamond assembly, functional seats/prongs, elastic deformation, validated STL, dense multi-stone accuracy, or manufacturing approval. Next proof: a measured solitaire with an independent round diamond and controlled mounting, using the neural mesh only as an explicitly approximate visual reference.
