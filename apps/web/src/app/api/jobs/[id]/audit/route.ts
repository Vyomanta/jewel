import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { failure, rawBody } from '@/lib/http';
import { getJob, sessionDir } from '@/lib/store';
import { auditAssembledRender } from '@/lib/vision/assembly-audit';

export const runtime = 'nodejs';

/**
 * Gate 4 Automated Post-Assembly Render Vision Audit Endpoint:
 * Accepts a rendered multi-angle PNG/JPEG (multipart `render` file) or reads
 * an existing `assembled-8angle-<jobId>.png` in the session folder, compares it
 * against `reference.png`, saves `gate4-audit-<jobId>.json`, and returns the verdict.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const job = await getJob((await ctx.params).id);
    const dir = sessionDir(job.sessionId);
    const originalPng = await readFile(path.join(dir, 'reference.png'));

    let renderBytes: Buffer;
    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.includes('multipart/form-data')) {
      const limited = await rawBody(request, 12 * 1024 * 1024);
      const form = await new Request(request.url, { method: 'POST', headers: request.headers, body: limited }).formData();
      const file = form.get('render');
      if (!(file instanceof File) || file.size === 0) {
        throw new Error('Upload a rendered contact-sheet PNG/JPEG in the `render` field.');
      }
      renderBytes = Buffer.from(await file.arrayBuffer());
      await writeFile(path.join(dir, `assembled-8angle-${job.id}.png`), renderBytes);
    } else {
      renderBytes = await readFile(path.join(dir, `assembled-8angle-${job.id}.png`));
    }

    const audit = await auditAssembledRender(originalPng, renderBytes);
    await writeFile(
      path.join(dir, `gate4-audit-${job.id}.json`),
      JSON.stringify({ ...audit, jobId: job.id, auditedAt: new Date().toISOString() }, null, 2),
    );
    return Response.json(audit);
  } catch (error) {
    return failure(error);
  }
}
