# Jewelry Vision-to-CAD

A 14-day, solitaire-first prototype separating visual metal reconstruction from gemstone metadata and procedural CAD. The working **Jewelry image lab** uploads a photograph, creates component/stone diagrams and inferred proxy views, and imports a fresh Colab TRELLIS metal mesh into a lit Three.js viewer.

## Run the image lab

```powershell
npm ci
npm run dev
```

Open http://127.0.0.1:3100. Server configuration belongs in ignored `apps/web/.env.local`: `GEMINI_API_KEY` and an account-accessible `GEMINI_MODEL`. The existing developer setup is configured. GPU inference runs in the new-account Google Colab T4, not on the 16 GB laptop.

Follow [the fresh Colab Pro workflow](docs/COLAB_PRO_WORKFLOW.md) for the self-contained notebook, automatic notebook relay and independent editable diamonds. Three real T4 automatic round trips and a fresh four-stone assembly/export passed; the four-view mesh still fragmented. See [actual results and accuracy limitations](docs/COLAB_PRO_RESULTS.md). The [previous image-lab instructions](docs/IMAGE_LAB.md) document the verified manual ZIP fallback and its limitations.

After the prepared notebook reaches `JEWEL_READY`, run `npm run colab` once to
connect automatic transfer. Reviewed uploads from new image studies are picked up
in queue order without copying job IDs or restarting after each result.

The diagrams and four views are approximate studies. Physical dimensions require a known reference; hidden geometry remains inferred. This is not the complete CAD assembly or a manufacturing-ready output.

Read [PRD](docs/PRD.md), [architecture](docs/ARCHITECTURE.md), [implementation status](docs/IMPLEMENTATION_STATUS.md), [technical audit](docs/TECHNICAL_AUDIT.md), and [measured TRELLIS A/B/C results](docs/TRELLIS_EXPERIMENT_RESULTS.md).

## Checks

```powershell
npm run check
npm run build
python -m unittest discover -s experiments/trellis/tests
```

Browser scripts under `tests/browser` exercise real provider calls and the preserved benchmark; they are explicit developer checks, not mocked CI tests. Do not install CUDA/model dependencies in the application environment. No training is performed.
