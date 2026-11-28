# Fresh Colab Pro notebook and automatic notebook transfer

Updated 2026-11-19. Three real automatic T4 reconstructions and fresh separate-gemstone exports have now completed. See [actual results and quality limitations](COLAB_PRO_RESULTS.md). The user chose continued Colab evaluation; no separate paid GPU service has been provisioned.

## Faster environment startup (added 2026-11-21)

The downloadable fresh-start notebook now caches the installed Python environment,
CUDA/compiler environment and pinned TRELLIS source as a compressed archive under
`RoyalBrilliance_VisionToCAD/trellis_cache/environments` in the mounted account's Drive.
Model weights remain in their existing separate cache. No credentials, Drive mount,
studies or reconstruction results are included in the environment archive.

The first successful setup installs and validates normally, then makes the one-time
archive copy. A compatible fresh session copies the archive to `/content`, checks its
SHA-256, safely extracts to the original paths and runs actual GPU attention, compiled
CUDA kernel, dependency and native-pipeline import checks. Running from the same
paths avoids relocating the fixed-prefix environments. Execution stays on local disk,
not the mounted Drive filesystem. The key includes the setup scripts, cache helper,
Linux release, architecture and libc. A missing, truncated or corrupt archive falls
back to ordinary installation before any environment is published. A failed real GPU
probe stops setup; start a fresh runtime and set `USE_ENVIRONMENT_CACHE = False` in
the setup cell to bypass a cache that fails compatibility checks. Existing files are
never deleted or replaced by restoration.

Use the latest **Download Colab notebook** from the app to obtain these cells. An
already open older notebook does not automatically change. Its current installation
can finish normally. To cache that already installed environment without reinstalling,
upload the generated `artifacts/colab-setup/Jewel_Save_Environment.py` to its Colab Files
pane, then run `%run /content/Jewel_Save_Environment.py` in a new cell after setup has
completed. This helper validates and saves only; it performs no package installation.
Future sessions use the updated notebook's restore cell. This does not preserve a
running GPU or bypass Colab timeouts.

Validation: nine new offline cache tests cover round-trip restore, corruption,
truncation, cache-key changes, path/link containment, existing-directory preservation,
mandatory GPU revalidation and stopping on failed probes. All 18 experiment Python
tests pass and all generated notebook Python cells parse. A real full environment
save/restore on Colab and the startup speed improvement have **not yet been measured**.
Allow substantial extra time and disk/Drive space for the first archive creation.

## Start in the Pro account

1. Download `experiments/trellis/Jewelry_Lab_Pro_Fresh_Start.ipynb`, also served by the website's **Download Colab notebook** link.
2. Upload it to Colab signed into the intended Pro account and save a copy in that account's Drive. Select Python 3 / **T4 GPU** to reproduce the tested environment. Other GPU types are deliberately rejected before installation.
3. Run the cells in order. Mount the intended account's Drive when Google asks. The notebook embeds all six setup/probe scripts, the checkpoint downloader, worker and notebook transfer functions; it does not depend on yesterday's `colab_setup` directory.
4. Wait for `JEWEL_READY`. A fresh account downloads the pinned official checkpoint; existing matching cache files are reused and verified. DINO/background-removal auxiliary weights can still download on the first inference.
5. Provide the saved notebook's `https://colab.research.google.com/drive/...` URL. The local relay opens this exact notebook with Google's normal MCP connection parameters. Leave the notebook open during explicit tests. Do not use a different scratchpad runtime for the GPU job.

## Local application and relay

### Ordinary automatic use (updated 2026-11-21)

From the project folder run `npm run colab`. It reuses the saved notebook and
working MCP Python interpreter, opens the notebook's normal connection link and
listens for reviewed queued jobs across **all** image studies. There is no job ID
to copy and it does not stop after the first result. A failed individual test is
recorded without stopping the queue if the notebook is still healthy. Concurrent
relay launches are prevented by an OS-held lock. A fresh/reset Colab runtime still
needs its normal setup and connection; idle polling happens on the laptop only.
The existing 30-minute laptop inactivity timeout remains configurable with
`--idle-minutes` when using the Python entry point.

The app exposes **Connect the prepared Colab notebook** while the handshake is
pending. The normal launcher accepts an optional replacement saved notebook URL:
`npm run colab -- https://colab.research.google.com/drive/NOTEBOOK_ID`.
`--job-id`, `--session-id` and `--once` remain explicit diagnostic options only.
When used, their scope is shown in status and a different queued upload is no
longer described as automatically served by that relay.

Two actual leftover queued experiments from 18 November were explicitly paused
for automatic dispatch during this upgrade (`86a9497f…` and `63187094…`). Their
files and jobs remain intact; cancel and requeue if they are wanted again. New
reviewed uploads have no age or fixed-job-ID restriction. Job leases, revision,
checksum, mask and one-GPU-job checks remain enforced.

Tests cover sequential jobs from different studies, continuing after an individual
failure, explicit diagnostic mode, idle polling without notebook execution,
single-instance locking, paused backlog, queue ordering and UI scope matching.

Run `npm run dev` from the repository root and open `http://127.0.0.1:3100`. Gemini credentials remain server-only in ignored `apps/web/.env.local`; the relay and notebook do not receive them.

Run the relay with a Python interpreter already containing the official `googlecolab/colab-mcp` package and its dependencies:

```powershell
python scripts/utilities/colab_relay.py --notebook-url 'https://colab.research.google.com/drive/NOTEBOOK_ID'
```

The ordinary system Python does not currently have MCP installed. This machine's previously working interpreter is `C:/Users/25002/AppData/Local/uv/cache/archive-v0/DNy8_b2l-7FBVj85/Scripts/python.exe`. It was successfully used for the real synthetic-byte bridge check. Treat this cache path as machine-specific; another machine needs its own installed environment.

The relay uses the official package's `ColabWebSocketServer` and the MCP SDK's `ClientSession`. It appends one visible code cell to the selected notebook, verifies that setup functions and the Drive manifest exist, and runs bounded transfer/inference calls in that cell. It never replaces setup cells. The website reports live relay status, preserving manual ZIP transfer as a fallback. The legacy fallback notebook still requires yesterday's Drive setup.

Queue a reviewed test in the website. The relay claims its lease, transfers the selected photo or four proxy images in bounded chunks, verifies the input hash, launches the existing real TRELLIS worker, forwards stages, retrieves the fresh mesh, verifies its hash and commits it through the existing revision/lease checks. The model then appears automatically in the viewer. A local inactivity timeout stops the relay after 30 minutes; there is no GPU idle keepalive or public tunnel. Notebook resets require setup/connection again. Cancellation and errors do not produce a substitute success.

## Independent gemstones

After a completed reconstruction, **Place separate diamonds** builds idealized faceted gemstones with the reviewed IDs/cuts. Supported template mounts provide only initial inferred proportions. Unsupported stones remain listed and disabled until manually included and placed. Adjust metal rotation, per-stone XYZ position, rotation and dimensions; save the layout to that reconstruction. The styled GLB includes enabled gemstones as independent named meshes and placement provenance. Hiding diamonds is a preview toggle; disabling an individual stone excludes it from the assembly export.

Coordinates are percentages of the largest raw-metal extent. This is not calibrated photo-to-mesh registration or measured CAD. The source blueprint's unknown 3D positions stay unknown. Original TRELLIS geometry is unchanged and separately downloadable. Seats, prong contact, collisions, manufacturing validity, full multi-stone fidelity and physical scale remain unverified.

## Initial preparation evidence (before the real GPU tests)

- All 33 TypeScript tests passed, including closed finite outward-facing facets for the 11 cut labels. Three notebook-transfer tests and nine existing experiment tests passed.
- The generated notebook's code cells parse locally. Fresh-account installer execution in the Pro runtime is pending.
- A real CPU scratchpad MCP round trip returned 204,800 synthetic bytes with matching SHA-256. Evidence: ignored `artifacts/colab-relay/transport-probe.json`. This tests the actual transport/parser without claiming GPU inference or Pro-account identity.
- In the real browser, yesterday's preserved solitaire mesh loaded with a separate diamond. A manual Y placement was saved and survived reload. The exported GLB parsed with distinct metal/stone nodes, manual placement provenance and transmission material extension. Evidence: ignored `artifacts/web-lab-verification/assembly-result.json`, `assembly-preview.jpg`; exported file in the user's Downloads folder.
- This preparation initially left Pro GPU inference pending. It is now superseded by the real tests in [the results report](COLAB_PRO_RESULTS.md). Physical accuracy remains unverified.

Official bridge: https://github.com/googlecolab/colab-mcp

Regenerate the self-contained notebook after any embedded source changes with `python scripts/utilities/build_pro_notebook.py`.
