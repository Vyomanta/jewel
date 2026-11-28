import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { body, failure } from '@/lib/http';
import { assetUrl, getJob, getSession, publicJob, saveJob, sessionDir } from '@/lib/store';
import { exportVendorCadPackage, parseGlbToThreeGroup } from '@/lib/reconstruction/cad-exporter';

export const runtime = 'nodejs';

const RequestSchema = z.object({
  ringSizeUs: z.number().min(3).max(15).default(7),
  innerDiameterMm: z.number().min(12).max(26).default(17.35),
  targetMetal: z.string().min(2).max(60).default('18K Yellow Gold'),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const job = await getJob((await ctx.params).id);
    if (job.status !== 'completed' || !job.modelUrl) {
      throw new Error('Complete the 3D metal reconstruction before generating the Vendor CAD package.');
    }
    const session = await getSession(job.sessionId);
    const data = RequestSchema.parse(await body(request).catch(() => ({})));

    const dir = sessionDir(session.id);
    const metalGlbBytes = new Uint8Array(await readFile(path.join(dir, `metal-${job.id}.glb`)));
    const metalGroup = parseGlbToThreeGroup(metalGlbBytes);
    const stones = session.analysis?.stones ?? job.stones ?? [];

    const exported = await exportVendorCadPackage({
      metalGroup,
      originalGlbBytes: metalGlbBytes,
      ...(session.analysis ? { analysis: session.analysis } : {}),
      stones,
      ringSizeUs: data.ringSizeUs,
      innerDiameterMm: data.innerDiameterMm,
      targetMetal: data.targetMetal,
    });

    const zipFilename = `vendor-cad-${job.id}.zip`;
    await writeFile(path.join(dir, zipFilename), exported.zipBytes);
    await writeFile(path.join(dir, `ring-master-${job.id}.3dm`), exported.master3dmBytes);
    await writeFile(path.join(dir, `cad-report-${job.id}.json`), JSON.stringify(exported.report, null, 2), 'utf8');

    job.cadPackageUrl = assetUrl(session.id, zipFilename);
    job.cadReport = exported.report;
    await saveJob(job);

    return Response.json({ job: publicJob(job), cadReport: exported.report });
  } catch (error) {
    return failure(error);
  }
}
