import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { generateFluxSemimountPrompt } from '../../apps/web/src/lib/vision/flux-prompt';

async function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), 'apps/web/.env.local');
  try {
    const raw = await readFile(envPath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  } catch {
    // env vars may already be set in shell
  }
}

async function main() {
  await loadEnvLocal();
  const rings = [
    {
      name: 'ring_gemstone_yellow_sapphire_18k',
      image: 'artifacts/rings-batch-output/ring_gemstone_yellow_sapphire_18k/01_original.jpg',
    },
    {
      name: '01_classic_round_solitaire',
      image: 'artifacts/rings-batch-output/01_classic_round_solitaire/01_original.jpg',
    },
    {
      name: 'ring_diamond_rose_gold_solitaire',
      image: 'C:/Users/25002/Desktop/Seshu/rind/rings/ring_diamond_rose_gold_solitaire.jpg',
    },
    {
      name: 'ring_diamond_halo_oval_grace',
      image: 'C:/Users/25002/Desktop/Seshu/rind/rings/ring_diamond_halo_oval_grace.jpg',
    },
  ];

  const outDir = path.resolve(process.cwd(), 'artifacts/flux2-prompt-eval/2026-11-27-v2');
  await mkdir(outDir, { recursive: true });

  const results: Array<Record<string, unknown>> = [];
  for (const ring of rings) {
    const imgPath = path.isAbsolute(ring.image) ? ring.image : path.resolve(process.cwd(), ring.image);
    const imgBuf = await readFile(imgPath);
    const res = await generateFluxSemimountPrompt(imgBuf);
    results.push({
      ring: ring.name,
      image: imgPath,
      spec: res.spec,
      prompt: res.prompt,
      usage: res.usage,
    });
    console.log(`\n=== ${ring.name} (${res.usage.model}, ${res.usage.totalTokenCount ?? '?'} tok, ${(res.usage.durationMs / 1000).toFixed(1)}s) ===`);
    console.log(`Architecture:    ${res.spec.settingArchitecture}`);
    console.log(`Primary Metal:   ${res.spec.primaryMetalColor} (inner: ${res.spec.innerBandMetalColor})`);
    console.log(`Secondary Metal: ${res.spec.secondaryMetalColor ?? 'none'}`);
    console.log(`Head Shape:      ${res.spec.headShape}`);
    console.log(`FLUX.2 Prompt:\n${res.prompt}`);
  }

  await writeFile(path.join(outDir, 'prompts.json'), JSON.stringify(results, null, 2));
  console.log(`\nSaved to ${path.join(outDir, 'prompts.json')}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
