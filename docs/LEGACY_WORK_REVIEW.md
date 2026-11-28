# Previous Royal Brilliance work: inspection and new Drive cache

Inspected 2026-11-17: `C:/Users/25002/Desktop/Seshu/rind`. Read-only review; the old project was not changed, launched, or copied wholesale. Credentials in `.env.local` were not needed or transferred.

## Findings

| Artifact | Observed behavior / evidence |
| --- | --- |
| `scripts/01_TRELLIS_One_Time_Drive_Setup.ipynb` | Python 3.10, PyTorch 2.4.0/CUDA 12.1, xFormers, spconv-cu120; Drive cache and environment archive creation |
| `scripts/02_TRELLIS_Daily_Fast_Server.ipynb` | Restores `/content/trellis_env` from Drive; repairs Python symlinks; launches a single-image Gradio/tunnel server |
| `scripts/TRELLIS_Google_Colab_Server.ipynb` | Alternative combined setup/server notebook with another cache layout |
| `scripts/trellis_server.py` | `pipeline.run()` single-image inference, background removal/padding, mesh export and Gaussian color transfer |
| `reconstructed_ring.glb` | Valid GLB v2 header and declared length; one mesh and one node |
| `public/models/trellis-latest-cache.glb` | Valid GLB v2 header and declared length; one mesh and one node |
| `rings/` | Existing reference photographs, which can be inspected individually before benchmark selection |

The notebooks contain no saved execution outputs. Existing GLBs show previous geometry artifacts, not a reproduced inference result, verified source-image relationship, calibrated geometry accuracy or metal-only reconstruction. Their geometry quality was not assessed by checking headers.

No TRELLIS `.pt`/`.pth`/`.safetensors` checkpoint or `trellis_env.tar.gz` archive was found locally outside generated/dependency/reference directories. `math-diamond.bin` is a small glTF geometry buffer, not model weights. Old notebook paths point to `/content/drive/MyDrive/trellis_cache`, with Hugging Face layouts differing between notebooks. The old Drive contents have not been read or verified.

## Reuse decisions

Reuse the separation between one-time model caching and daily inference, the independent Python environment, source-image preservation, and GLB inspection. Do not carry over unconditional success messages or unverified startup-time/size promises. The old notebooks use unchecked notebook shell commands; a failed command can be followed by a misleading final success print.

The old server injects placeholder Kaolin/rasterizer modules and bypasses some dependency checks. Those can satisfy imports without establishing real backend functionality. The new inference path will require explicit dependency and operation checks instead. No old notebook calls `run_multi_image()`; upstream support must be verified in the installed checkout.

The previous Next.js reconstruction route can return a disk-cached GLB when the tunnel is unavailable (including source label `trellis-cloud-gpu-cache`). Keep that provenance distinction during any later selective port; a cached asset cannot count as a fresh reconstruction. Free-Colab interactive notebook execution remains the selected experiment route rather than a persistent public server.

The previous notebooks use `JeffreyXiang/TRELLIS-image-large`; the model page currently redirects to the official `microsoft/TRELLIS-image-large`. Fresh cache creation uses the canonical ID and checkpoint revision `25e0d31ffbebe4b5a97464dd851910efc3002d96`, resolved from official model metadata during this review. [Official model](https://huggingface.co/microsoft/TRELLIS-image-large).

## New account plan

The connected Drive profile is not the destination account, as confirmed by the user. No files or folders were written through that connector. The new cache notebook mounts whichever account the user explicitly chooses in Colab; it cannot independently verify the mounted account identity.

Run `experiments/trellis/01_new_account_drive_cache.ipynb` while signed into the new account. It uses an isolated download helper environment and downloads the pinned official checkpoint directly to:

```text
MyDrive/RoyalBrilliance_VisionToCAD/trellis_cache/
  models/TRELLIS-image-large/<checkpoint revision>/
  checkpoint_manifest.json
```

The plan cell reads model metadata without downloading weights. The download cell checks all expected file lengths, calculates SHA256, compares upstream LFS hashes where supplied, and writes its success manifest only after verification. Snapshot download metadata supports interrupted-download recovery. No TRELLIS class is imported or instantiated. DINO/other auxiliary caches, inference environment portability and actual inference remain separate steps.

If the previous account remains accessible, a verified independent copy of its cache is another option. Sharing a shortcut alone does not place an independent copy in the new account. Fresh public-checkpoint download avoids transferring several GB through the laptop.

Prepared a small transfer ZIP containing only the new notebook, download helper and README. It contains no model weights, old environment archive or account credentials. The cache notebook has not been executed in Colab, and new-account Drive storage has not been populated yet. The helper's offline tests use synthetic bytes and do not constitute a real checkpoint download or inference.

Reference: [Hugging Face revision-pinned downloads](https://huggingface.co/docs/huggingface_hub/v0.26.5/guides/download).
