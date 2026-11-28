import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';

const REPO_ROOT = path.resolve(process.cwd(), '../..');
const GLB_PATH = path.join(
  REPO_ROOT,
  'artifacts',
  'semimount-trellis2',
  '2026-11-22',
  'threestone_semimount',
  'metal.glb',
);

export async function GET(request: Request) {
  try {
    const data = await readFile(GLB_PATH);
    const url = new URL(request.url);
    const headers: Record<string, string> = {
      'Content-Type': 'model/gltf-binary',
      'Cache-Control': 'public, max-age=3600',
    };
    if (url.searchParams.get('download') === '1') {
      headers['Content-Disposition'] = 'attachment; filename="threestone-semimount-metal.glb"';
    }
    return new NextResponse(data, { status: 200, headers });
  } catch {
    return NextResponse.json({ error: 'Preloaded semi-mount GLB not found.' }, { status: 404 });
  }
}
