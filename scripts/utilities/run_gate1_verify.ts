import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { verifySemimountImage } from '../../apps/web/src/lib/vision/flux-verify';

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
  } catch {}
}

async function main() {
  await loadEnvLocal();
  const [origPath, semiPath, promptFile] = process.argv.slice(2);
  if (!origPath || !semiPath || !promptFile) {
    throw new Error('Usage: run_gate1_verify.ts <origPath> <semiPath> <promptFile>');
  }
  const [origBuf, semiBuf, prompt] = await Promise.all([
    readFile(origPath),
    readFile(semiPath),
    readFile(promptFile, 'utf-8'),
  ]);
  const verdict = await verifySemimountImage(origBuf, semiBuf, prompt);
  console.log('GATE1_JSON:' + JSON.stringify(verdict));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
