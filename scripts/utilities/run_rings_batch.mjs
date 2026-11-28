/**
 * Automated Ring 3D + CAD + 8-Angle Black-Velvet Batch Runner.
 *
 * Drives the local Next.js app (http://127.0.0.1:3100) + connected Colab L4 relay:
 *   1. Upload original ring photo -> POST /api/sessions
 *   2. 2-pass Gemini Vision + Pattern analysis -> POST /api/sessions/:id/analyze
 *   3. Open-source FLUX.2-klein-4B semi-mount + TRELLIS.2 1024_cascade -> POST /api/sessions/:id/jobs
 *   4. Poll until Colab L4 completes (metal.glb + processed semi-mount returned)
 *   5. Millimeter 5-layer Rhino .3dm + .stl + BOM ZIP -> POST /api/jobs/:id/cad-export
 *   6. Copy outputs into artifacts/rings-batch-output/<slug>/ and render 8-angle Black Velvet sheet
 *
 * Usage:
 *   node scripts/utilities/run_rings_batch.mjs <img1> [img2 ...]
 */

import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const APP = process.env.JEWEL_APP_URL || 'http://127.0.0.1:3100';
const OUT_ROOT = path.resolve('artifacts/rings-batch-output');
const SESSIONS_ROOT = path.resolve('artifacts/web-lab/sessions');

const images = process.argv.slice(2);
if (images.length === 0) {
  console.error('Usage: node scripts/utilities/run_rings_batch.mjs <image1> [image2 ...]');
  process.exit(1);
}

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function apiJson(url, init) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status} on ${url}`);
  return data;
}

async function processRing(imagePath) {
  const absImg = path.resolve(imagePath);
  const slug = path.basename(absImg, path.extname(absImg)).replace(/[^a-zA-Z0-9_-]+/g, '_');
  const ringOutDir = path.join(OUT_ROOT, slug);
  await mkdir(ringOutDir, { recursive: true });
  const tStart = Date.now();
  console.log(`\n=== [${slug}] Starting ===`);

  // 1. Upload
  const bytes = await readFile(absImg);
  const form = new FormData();
  const ext = path.extname(absImg).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  form.append('image', new Blob([bytes], { type: mime }), path.basename(absImg));
  form.append('ringSizeUs', '7');
  form.append('referenceDiameter', '17.35');
  form.append('targetMetal', '18K White Gold');
  const session = await apiJson(`${APP}/api/sessions`, { method: 'POST', body: form });
  console.log(`[${slug}] Uploaded session ${session.id.slice(0, 8)}`);

  // 2. Analyze
  const analyzed = await apiJson(`${APP}/api/sessions/${session.id}/analyze`, { method: 'POST' });
  const analysis = analyzed.analysis;
  console.log(`[${slug}] Analyzed: category=${analysis.category}, stones=${analysis.stones.length}, title="${analysis.title}"`);
  if (analysis.category !== 'ring') {
    console.log(`[${slug}] Skipping non-ring category: ${analysis.category}`);
    return { slug, status: 'skipped_non_ring', category: analysis.category };
  }

  // 3. Queue FLUX.2-klein-4B semi-mount -> TRELLIS.2 1024_cascade on connected Colab L4
  const job = await apiJson(`${APP}/api/sessions/${session.id}/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'single',
      reviewed: true,
      generateOpenSourceSemimount: true,
      maskInset: 0.08,
      stones: analysis.stones,
    }),
  });
  console.log(`[${slug}] Queued Colab L4 job ${job.id.slice(0, 8)} (FLUX.2 -> TRELLIS.2)`);

  // 4. Poll until completed or failed
  let finalJob = job;
  let lastStage = '';
  const deadline = Date.now() + 12 * 60 * 1000;
  while (Date.now() < deadline) {
    finalJob = await apiJson(`${APP}/api/jobs/${job.id}`);
    if (finalJob.stage && finalJob.stage !== lastStage) {
      lastStage = finalJob.stage;
      console.log(`[${slug}] Stage: ${lastStage}`);
    }
    if (finalJob.status === 'completed') break;
    if (finalJob.status === 'failed' || finalJob.status === 'cancelled') {
      throw new Error(`Colab job failed: ${finalJob.error || finalJob.status}`);
    }
    await sleep(3000);
  }
  if (finalJob.status !== 'completed') {
    throw new Error('Colab job timed out after 12 minutes');
  }

  // 5. Generate Vendor CAD Package (.3dm + .stl + BOM JSON + ZIP)
  const cadRes = await apiJson(`${APP}/api/jobs/${job.id}/cad-export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ringSizeUs: 7, innerDiameterMm: 17.35, targetMetal: '18K White Gold' }),
  });
  console.log(`[${slug}] Vendor CAD .3dm verified: ${cadRes.cadReport?.roundTrip3dm?.objectCount} objects, ${cadRes.cadReport?.stoneCount} stones`);

  // 6. Copy canonical artifacts into artifacts/rings-batch-output/<slug>/
  const sDir = path.join(SESSIONS_ROOT, session.id);
  const origDst = path.join(ringOutDir, `01_original${ext}`);
  const smDst = path.join(ringOutDir, '02_semimount_verified.png');
  const glbDst = path.join(ringOutDir, '03_metal_hollow.glb');
  const dmDst = path.join(ringOutDir, '05_vendor_master.3dm');
  const zipDst = path.join(ringOutDir, '05_vendor_cad_package.zip');

  await copyFile(absImg, origDst);
  await copyFile(path.join(sDir, `processed-${job.id}.png`), smDst);
  await copyFile(path.join(sDir, `metal-${job.id}.glb`), glbDst);
  await copyFile(path.join(sDir, `ring-master-${job.id}.3dm`), dmDst);
  await copyFile(path.join(sDir, `vendor-cad-${job.id}.zip`), zipDst);

  // 7. Render 8-Angle Black Velvet Verification Views + Contact Sheet
  await execFileAsync(
    'node',
    [
      'scripts/utilities/render_8angle_sheet.mjs',
      '--glb', glbDst,
      '--original', origDst,
      '--semimount', smDst,
      '--out-dir', ringOutDir,
    ],
    { timeout: 120_000 },
  );

  const elapsedSec = Number(((Date.now() - tStart) / 1000).toFixed(1));
  const summary = {
    slug,
    status: 'completed',
    sessionId: session.id,
    jobId: job.id,
    title: analysis.title,
    stoneCount: analysis.stones.length,
    elapsedSec,
    report: finalJob.report ?? null,
    cadReport: cadRes.cadReport ?? null,
    contactSheet: path.join(ringOutDir, '07_8angle_contact_sheet.png'),
  };
  await writeFile(path.join(ringOutDir, 'ring_summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(`[${slug}] DONE in ${elapsedSec}s -> ${summary.contactSheet}`);
  return summary;
}

const results = [];
for (const img of images) {
  try {
    results.push(await processRing(img));
  } catch (err) {
    console.error(`[ERROR] ${img}:`, err.message);
    results.push({ image: img, status: 'failed', error: err.message });
  }
}

await mkdir(OUT_ROOT, { recursive: true });
await writeFile(path.join(OUT_ROOT, 'batch_summary.json'), JSON.stringify(results, null, 2), 'utf8');
console.log('\n=== BATCH COMPLETE ===');
console.log(JSON.stringify(results.map(r => ({ slug: r.slug || r.image, status: r.status, elapsedSec: r.elapsedSec, error: r.error })), null, 2));
