# Jewel — start here

3 December update: the live upload flow now verifies analysis overlays, strictly
checks metal-only conditioning, inspects actual 3D metal from four views, and
automatically audits/repairs the browser assembly. CAD export requires an accepted
snapshot of the current edited assembly. Old completed meshes are preserved but
do not inherit new approvals. Restart the OneClick Colab cell after updating the
app: worker protocol 2 is required. The new audit adds processing time and may
request better evidence instead of accepting an uncertain reconstruction.
See the 3 December implementation entry in `docs/WORK_LOG.md` for test evidence
and remaining validation limits.

Updated: 20 November 2026. Main working folder: `C:\Users\25002\Desktop\Jewel`.

21 November update: the app's downloadable fresh-start notebook now has Drive-backed
environment archive save/restore with checksums, setup/ABI keys and mandatory GPU
probes. All 18 experiment Python tests pass. Full Colab archive restoration and timing
remain unverified. See `docs/COLAB_PRO_WORKFLOW.md`. Existing open notebooks retain
their older cells until explicitly updated.

21 November presentation update: `docs/PRESENTABLE_SOLITAIRE.md` describes the
photo-guided procedural solitaire rebuild, separate faceted gemstone, improved viewer,
saved/exported preview and misplaced-mask guard. This is explicitly separate from the
unchanged original TRELLIS result. Final images and GLBs are under
`artifacts/presentable-solitaire/`; physical accuracy remains unvalidated.

21 November relay update: `npm run colab` starts the normal automatic relay using
the saved notebook and MCP environment. It watches reviewed uploads across image
studies and continues after each result; job IDs and `--once` are diagnostic only.
The app reports a restricted connection honestly. Two unused 18 November queued
experiments were paused for auto-dispatch; their jobs/files are preserved.

This folder contains the complete project source, PRD, documentation, tests, Colab notebooks and scripts, Git metadata, private local configuration, original/reference images, generated views, GPU results, exported GLBs, screenshots and saved studies copied from `C:\Users\25002\Documents\ChatGPT\Jewel`. The original folder was retained. Only reinstallable dependencies/build caches were excluded (`node_modules`, `.next`, `.venv`, `__pycache__`, `*.tsbuildinfo`).

## Read these first

- [Development status and production readiness](docs/DEVELOPMENT_STATUS_AND_PRODUCTION_READINESS.md): current capabilities, unresolved gaps, complete architecture and acceptance requirements.
- `docs/PRD.md`: complete product requirements.
- `docs/IMPLEMENTATION_STATUS.md`: detailed implementation history and latest milestone.
- `docs/COLAB_PRO_RESULTS.md`: actual GPU results, timings, evidence and quality limitations.
- `docs/COLAB_PRO_WORKFLOW.md`: fresh setup and automatic notebook transfer instructions.
- `docs/ARCHITECTURE.md`: application and GPU boundaries.

## Implemented and actually verified

- Local Next.js image upload, saved sessions and server-side Gemini image analysis.
- Component diagrams, individual stone IDs/cuts, editable visible removal contours and review provenance.
- Four metal-only views rendered from one inferred procedural proxy.
- Fresh-account T4 setup notebook: `experiments/trellis/Jewelry_Lab_Pro_Fresh_Start.ipynb`.
- Automatic local-app -> official Colab MCP -> TRELLIS -> local viewer transfer, with job/revision/lease/checksum checks. No manual job ZIPs needed in the tested path.
- Three real T4 jobs completed on 19 November: solitaire photo, four-stone photo and four generated views/multidiffusion.
- Independent idealized gemstones, manual position/rotation/size/color editing, saved per-job layouts and GLB export. A four-stone assembly exported G001–G004 as separate objects.
- Specific saved jobs reopen with `?session=SESSION_ID&job=JOB_ID`.
- Last verification: 33 TypeScript tests, three notebook-transfer tests and production build passed. Nine existing experiment tests passed earlier.

## What remains / next priorities

1. Fix reconstruction quality before declaring the method proven. The photo-based four-stone mesh has a distorted mounting. The four-view result split into EIGHT metal components and failed the intact-setting requirement. A watertight result alone is insufficient.
2. Implement reliable photo/blueprint-to-mesh alignment. Current stone placement and metal orientation were manually adjusted in normalized coordinates; physical scale is unknown.
3. Improve stone masks while preserving supporting metal. Fresh AI contours needed agent correction despite high confidence.
4. Build and validate functional seats/prongs, stone contact and collision checks. Current geometry is a visual prototype.
5. Improve proxy fidelity and unsupported settings. The proxy supports the center plus two shoulders; its inner-band accent was omitted and later placed manually in the assembly. Dense pave and decorative metal remain unsupported.
6. Validate against measured solitaire and multi-stone references before any accuracy or manufacturing claim. No validated STL/STEP or manufacturing-ready output exists.
7. Improve warm model reuse/transfer latency after geometry quality. Inference took about 15–34 seconds; complete jobs took about 150–217 seconds including loading and transfer.

## Important outputs

- Best current four-stone visual assembly: `artifacts/colab-relay/41cf1081-7b4e-4f39-873c-66aba1ad9ca2/assembled-four-stone.glb`.
- Fresh solitaire assembly: `artifacts/colab-relay/bccaed11-3607-451e-b011-740fe261aab5/assembled-solitaire.glb`.
- Four-stone screenshot: `artifacts/web-lab-verification/pro-multi-stone-assembly.jpg`.
- Failed four-view screenshot: `artifacts/web-lab-verification/pro-four-view-metal.jpg`.
- Machine-readable comparison: `experiments/trellis/results/colab-pro-2026-11-19/comparison.json`.
- All original sessions, inputs, views and untouched returned meshes: `artifacts/web-lab/`.

## Resume locally

```powershell
cd C:\Users\25002\Desktop\Jewel
npm ci
npm run dev
```

Open `http://127.0.0.1:3100`. If an older server already occupies port 3100, stop that development server first so it does not keep serving the Documents copy. Dependencies/build outputs can be recreated; no source or experimental outputs need to be regenerated.

Private server configuration was copied in `apps/web/.env.local`; keep it untracked. Do not paste credentials into notebooks or browser code. The Intel-only laptop is the app/viewer machine; TRELLIS runs on the Colab NVIDIA GPU.

The notebook was previously saved at `https://colab.research.google.com/drive/1U1U-Tm_TncgvKz1PgKBZRmWsnC3mRqNu`. Its current runtime has NOT been verified after this copy. MCP connection links are temporary and old tokens/status files must not be assumed live. Reconnect to the exact prepared notebook; rerun environment setup only if its runtime was reset.

Relay entry point: `scripts/utilities/colab_relay.py`. Use a Python environment containing the official Colab MCP dependencies, as described in `docs/COLAB_PRO_WORKFLOW.md`. The earlier relay was scoped to study `052461f0-2c2a-4c05-a140-077b4953789b`; do not assume it automatically serves another study. Preserve old queued jobs and original evidence unless deliberately superseding them.

No model training, paid GPU rental or public app deployment was performed. Continue work in THIS Desktop folder.
