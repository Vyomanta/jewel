import { requireGate } from '@/lib/pipeline';
import { VerifiedLayoutSchema } from '@/lib/reconstruction/verified-assembly';
import { hash } from '@/lib/store';
import { z } from 'zod';
import { body, failure } from '@/lib/http';
import { assetUrl, getJob, getSession, publicJob, readSessionFile, saveJob, writeSessionFile } from '@/lib/store';
import { exportVendorCadPackage, parseGlbToThreeGroup } from '@/lib/reconstruction/cad-exporter';

export const runtime = 'nodejs';

const RequestSchema = z.object({
  ringSizeUs: z.number().min(3).max(15).default(7),
  innerDiameterMm: z.number().min(12).max(26).default(17.35),
  targetDimensionMm: z.number().min(4).max(500).optional(),
  targetMetal: z.string().min(2).max(60).default('18K Yellow Gold'),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const job = await getJob((await ctx.params).id);
    if (job.status !== 'completed' || !job.modelUrl) {
      throw new Error('Complete the 3D metal reconstruction before generating the Vendor CAD package.');
    }
    const session = await getSession(job.sessionId);
    if(session.analysisRevision!==job.analysisRevision)throw new Error('The analysis changed; rebuild and verify the current design.');
    requireGate(session.analysisGate,'Step 2 analysis',job.analysisRevision);
    requireGate(job.gates?.semimount,'Step 3 semi-mount');
    requireGate(job.gates?.metal3d,'Step 4 metal',String(job.report?.modelSha256??''));
    if(!job.verifiedAssemblyHash)throw new Error('Verify and save the current assembly in the 3D Studio before CAD export.');
    requireGate(job.gates?.assembly,'Step 5 assembly',job.verifiedAssemblyHash);
    const layout=VerifiedLayoutSchema.parse(JSON.parse((await readSessionFile(session.id,`verified-layout-${job.id}.json`)).toString('utf8')));
    const snapshot=await readSessionFile(session.id,`verified-metal-${job.id}.glb`);
    if(hash(JSON.stringify(layout)+hash(snapshot))!==job.verifiedAssemblyHash)throw new Error('Verified snapshot changed; re-verify before export.');
    const data = RequestSchema.parse(await body(request).catch(() => ({})));

    const metalGlbBytes = new Uint8Array(await readSessionFile(session.id, `verified-metal-${job.id}.glb`));
    const metalGroup = parseGlbToThreeGroup(metalGlbBytes);
    const stones = session.analysis?.stones ?? job.stones ?? [];

    const exported = await exportVendorCadPackage({
      metalGroup,
      verifiedPlaced: layout.stones,
      verification: job.gates,
      originalGlbBytes: metalGlbBytes,
      ...(session.analysis ? { analysis: session.analysis } : {}),
      stones,
      ringSizeUs: data.ringSizeUs,
      innerDiameterMm: data.innerDiameterMm,
      ...(data.targetDimensionMm ? { targetDimensionMm: data.targetDimensionMm } : {}),
      targetMetal: data.targetMetal,
    });

    const zipFilename = `vendor-cad-${job.id}.zip`;
    await writeSessionFile(session.id, zipFilename, exported.zipBytes, 'application/zip');
    await writeSessionFile(session.id, `ring-master-${job.id}.3dm`, exported.master3dmBytes, 'application/octet-stream');
    await writeSessionFile(session.id, `cad-report-${job.id}.json`, JSON.stringify(exported.report, null, 2), 'application/json');

    const current=await getJob(job.id);
    if((await getSession(session.id)).analysisRevision!==job.analysisRevision)throw new Error('Analysis changed during export. Re-verify the latest design.');
    if(current.verifiedAssemblyHash!==job.verifiedAssemblyHash||current.assemblyEditRevision!==job.assemblyEditRevision)throw new Error('Design changed during export. Export the latest verified revision.');
    job.gates={...job.gates,export:{stage:'export',status:'passed',attempt:1,maxAttempts:1,score:null,defects:[],inputHash:job.verifiedAssemblyHash,checkedAt:new Date().toISOString(),actionTaken:'Reopened .3dm; verified units and object count; exported accepted snapshot'}};
    job.cadPackageUrl = assetUrl(session.id, zipFilename);
    job.cadReport = exported.report;
    await saveJob(job);

    return Response.json({ job: publicJob(job), cadReport: exported.report });
  } catch (error) {
    return failure(error);
  }
}
