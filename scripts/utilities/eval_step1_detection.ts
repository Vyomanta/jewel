import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { analyze } from '../../apps/web/src/lib/vision.ts';
import { diagrams } from '../../apps/web/src/lib/diagrams.ts';
import { sessionDir } from '../../apps/web/src/lib/store.ts';
import type { LabSession } from '../../apps/web/src/lib/lab-schema.ts';

async function loadEnv(envPath: string) {
  if (!existsSync(envPath)) return;
  const text = await readFile(envPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1]!;
    const val = m[2]!.replace(/^['"]|['"]$/g, '');
    if (!process.env[key]) process.env[key] = val;
  }
}

async function runOne(imagePath: string, outRoot: string) {
  const raw = await readFile(imagePath);
  const png = await sharp(raw).rotate().png().toBuffer();
  const meta = await sharp(png).metadata();
  const width = meta.width ?? 1000;
  const height = meta.height ?? 1000;
  const id = crypto.randomUUID();
  const dir = sessionDir(id);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'reference.png'), png);

  const session: LabSession = {
    id,
    createdAt: new Date().toISOString(),
    imageUrl: `/api/assets/${id}/reference.png`,
    originalUrl: `/api/assets/${id}/reference.png`,
    width,
    height,
    sha256: crypto.createHash('sha256').update(png).digest('hex'),
    referenceDiameter: null,
  };

  const started = Date.now();
  const result = await analyze(session);
  session.analysis = result.analysis;
  session.analysisRevision = result.analysisRevision;
  session.analysisModel = result.analysisModel;
  await diagrams(session);

  const usagePath = path.join(dir, 'vision-usage.json');
  const usage = existsSync(usagePath) ? JSON.parse(await readFile(usagePath, 'utf8')) : { calls: [] };
  const totalTokens = usage.calls.reduce((sum: number, c: { totalTokenCount?: number | null }) => sum + (c.totalTokenCount ?? 0), 0);

  const name = path.basename(imagePath, path.extname(imagePath)).replace(/[^a-zA-Z0-9_-]+/g, '_');
  const sampleOut = path.join(outRoot, name);
  await mkdir(sampleOut, { recursive: true });
  for (const f of ['reference.png', 'annotations.svg', 'metal-seat-preview.png', 'analysis.json', 'vision-usage.json']) {
    const src = path.join(dir, f);
    if (existsSync(src)) await writeFile(path.join(sampleOut, f), await readFile(src));
  }

  const pass1Count = result.analysis.stones.filter(s => (s.source ?? 'pass1') === 'pass1').length;
  const pass2Count = result.analysis.stones.filter(s => s.source === 'pass2_crop').length;

  return {
    file: path.basename(imagePath),
    sessionId: id,
    category: result.analysis.category,
    shankStyle: result.analysis.ring.shankStyle ?? 'unknown',
    settingType: result.analysis.ring.settingType,
    stoneZones: result.analysis.stoneZones?.length ?? 0,
    stonesTotal: result.analysis.stones.length,
    stonesPass1: pass1Count,
    stonesPass2: pass2Count,
    cuts: [...new Set(result.analysis.stones.map(s => s.cut))],
    calls: usage.calls.length,
    totalTokens,
    durationSec: Number(((Date.now() - started) / 1000).toFixed(1)),
    outDir: sampleOut,
  };
}

async function main() {
  const repoRoot = process.cwd();
  await loadEnv(path.join(repoRoot, 'apps', 'web', '.env.local'));
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error('Usage: node scripts/utilities/eval_step1_detection.ts <image1> [image2 ...]');
    process.exit(1);
  }
  const tag = process.env.EVAL_TAG?.trim();
  const folder = tag ? `${new Date().toISOString().slice(0, 10)}-${tag}` : new Date().toISOString().slice(0, 10);
  const outRoot = path.join(repoRoot, 'artifacts', 'step1-eval', folder);
  await mkdir(outRoot, { recursive: true });

  const results = [];
  for (const file of files) {
    console.log(`Evaluating: ${path.basename(file)} ...`);
    const summary = await runOne(file, outRoot);
    console.log(JSON.stringify(summary));
    results.push(summary);
  }
  await writeFile(path.join(outRoot, 'summary.json'), JSON.stringify(results, null, 2));
  console.log(`\nSaved Step 1 evaluation summary to ${path.join(outRoot, 'summary.json')}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
