import { failure, rawBody } from '@/lib/http';
import { getJob, readStoreFile, writeStoreFile } from '@/lib/store';
import {
  auditAssembledRender,
  type PriorRepairAttemptSummary,
} from '@/lib/vision/assembly-audit';
import { applyRepairDirectivesToPlacement } from '@/lib/reconstruction/assembly-repair';
import type { PlacedStone3D } from '@/lib/reconstruction/stone-placement';

export const runtime = 'nodejs';

/**
 * Gate 4 Automated Post-Assembly Render Vision Audit & Closed-Loop Repair Endpoint:
 * - Accepts a rendered multi-angle PNG/JPEG (multipart `render` file, optional
 *   `targetScore`, `currentMetalHex`, `priorAttempts`, and `placedStones` JSON),
 *   or reads an existing `assembled-8angle-<jobId>.png` from dual-mode storage.
 * - Compares it against `reference.png`, returns 0..10 score + bounded `repairDirectives`.
 * - When `placedStones` is supplied and score < targetScore with `route="gate3_local_repair"`,
 *   also computes and returns `repairedPlacement` so the client can immediately re-render
 *   and loop until targetScore (default 9/10) is reached.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const job = await getJob((await ctx.params).id);
    const sessionPrefix = `sessions/${job.sessionId}`;
    const originalPng = await readStoreFile(`${sessionPrefix}/reference.png`);

    let renderBytes: Buffer;
    let targetScore = 9;
    let currentMetalHex = '#e4e8ee';
    let priorAttempts: PriorRepairAttemptSummary[] = [];
    let placedStones: PlacedStone3D[] | null = null;

    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.includes('multipart/form-data')) {
      const limited = await rawBody(request, 12 * 1024 * 1024);
      const form = await new Request(request.url, { method: 'POST', headers: request.headers, body: limited }).formData();
      const file = form.get('render');
      if (!(file instanceof File) || file.size === 0) {
        throw new Error('Upload a rendered contact-sheet PNG/JPEG in the `render` field.');
      }
      renderBytes = Buffer.from(await file.arrayBuffer());
      await writeStoreFile(`${sessionPrefix}/assembled-8angle-${job.id}.png`, renderBytes, 'image/png');

      const ts = form.get('targetScore');
      if (typeof ts === 'string' && ts.trim()) {
        const n = Number(ts);
        if (Number.isFinite(n)) targetScore = Math.max(8, Math.min(10, Math.round(n)));
      }
      const mh = form.get('currentMetalHex');
      if (typeof mh === 'string' && mh.trim()) currentMetalHex = mh.trim();

      const priorRaw = form.get('priorAttempts');
      if (typeof priorRaw === 'string' && priorRaw.trim()) {
        try {
          const parsed = JSON.parse(priorRaw);
          if (Array.isArray(parsed)) priorAttempts = parsed as PriorRepairAttemptSummary[];
        } catch {
          // Ignore malformed optional priorAttempts
        }
      }
      const placedRaw = form.get('placedStones');
      if (typeof placedRaw === 'string' && placedRaw.trim()) {
        try {
          const parsed = JSON.parse(placedRaw);
          if (Array.isArray(parsed)) placedStones = parsed as PlacedStone3D[];
        } catch {
          // Ignore malformed optional placedStones
        }
      }
    } else {
      renderBytes = await readStoreFile(`${sessionPrefix}/assembled-8angle-${job.id}.png`);
    }

    const audit = await auditAssembledRender(originalPng, renderBytes, {
      targetScore,
      priorAttempts,
      currentMetalHex,
    });

    const repairedPlacement =
      placedStones &&
      !audit.reachedTarget &&
      audit.repairDirectives &&
      audit.repairDirectives.route === 'gate3_local_repair'
        ? applyRepairDirectivesToPlacement(placedStones, currentMetalHex, audit.repairDirectives)
        : null;

    const payload = {
      ...audit,
      repairedPlacement,
      jobId: job.id,
      auditedAt: new Date().toISOString(),
    };
    await writeStoreFile(
      `${sessionPrefix}/gate4-audit-${job.id}.json`,
      JSON.stringify(payload, null, 2),
      'application/json',
    );
    return Response.json(payload);
  } catch (error) {
    return failure(error);
  }
}
