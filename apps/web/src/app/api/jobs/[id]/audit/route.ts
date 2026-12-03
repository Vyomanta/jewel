import {primaryEvidence} from '@/lib/vision/primary-evidence';
import { z } from 'zod';
import sharp from 'sharp';
import { failure, rawBody, body } from '@/lib/http';
import { getJob, getSession, hash, readSessionFile, saveJob, writeSessionFile, assetUrl, writeStoreFile, readStoreFile, listStoreFiles } from '@/lib/store';
import { requireGate } from '@/lib/pipeline';
import { auditAssembledRender } from '@/lib/vision/assembly-audit';
import { applyRepairDirectivesToPlacement } from '@/lib/reconstruction/assembly-repair';
import { VerifiedLayoutSchema, validatePlacedAssembly } from '@/lib/reconstruction/verified-assembly';
import { parseGlbToThreeGroup } from '@/lib/reconstruction/cad-exporter';

export const runtime = 'nodejs';
export const maxDuration = 180;

export async function PUT(request:Request,ctx:{params:Promise<{id:string}>}){
  try{
    const data=z.object({editRevision:z.string().uuid(),snapshotHash:z.string().regex(/^[a-f0-9]{64}$/),offset:z.number().int().min(0).max(24*1024*1024),data:z.string().max(2_700_000)}).parse(await body(request,3*1024*1024));
    const job=await getJob((await ctx.params).id);
    if(job.assemblyEditRevision!==data.editRevision)throw new Error('Snapshot belongs to an outdated edit');
    const bytes=Buffer.from(data.data,'base64');
    if(!bytes.length||bytes.length>1_900_000||data.offset+bytes.length>24*1024*1024)throw new Error('Invalid snapshot chunk');
    await writeStoreFile(`assembly-chunks/${job.id}/${data.editRevision}/${data.snapshotHash}/${String(data.offset).padStart(10,'0')}.bin`,bytes);
    return Response.json({ok:true});
  }catch(e){return failure(e);}
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { editRevision } = z.object({editRevision:z.string().min(1).max(100)}).parse(await body(request));
    const job=await getJob((await ctx.params).id);
    job.assemblyEditRevision=editRevision;
    if(job.gates?.assembly) job.gates.assembly={...job.gates.assembly,status:'stale'};
    if(job.gates?.export) job.gates.export={...job.gates.export,status:'stale'};
    delete job.verifiedAssemblyHash;delete job.cadPackageUrl;delete job.cadReport;
    await saveJob(job);return Response.json({ok:true});
  } catch(e){return failure(e);}
}

export async function GET(request: Request, ctx: {params:Promise<{id:string}>}) {
  try {const job=await getJob((await ctx.params).id);let snapshot={};
    if(new URL(request.url).searchParams.has('snapshot')&&job.verifiedAssemblyHash&&job.gates?.assembly?.status==='passed')snapshot={layout:JSON.parse((await readSessionFile(job.sessionId,`verified-layout-${job.id}.json`)).toString('utf8')),metalUrl:assetUrl(job.sessionId,`verified-metal-${job.id}.glb`)};
    return Response.json({gates:job.gates??{},editRevision:job.assemblyEditRevision,...snapshot},{headers:{'Cache-Control':'no-store'}});}catch(e){return failure(e);}
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  let attemptedJobId:string|undefined;
  let attemptedRevision:string|undefined;
  try {
    const job = await getJob((await ctx.params).id);attemptedJobId=job.id;
    const session=await getSession(job.sessionId);
    if(job.status!=='completed'||job.analysisRevision!==session.analysisRevision||!session.analysis)throw new Error('A current verified metal reconstruction is required.');
    requireGate(session.analysisGate,'Step 2 analysis',job.analysisRevision);
    requireGate(job.gates?.semimount,'Step 3 semi-mount');
    requireGate(job.gates?.metal3d,'Step 4 metal',String(job.report?.modelSha256??''));
    const limited=await rawBody(request,30*1024*1024);
    const form=await new Request(request.url,{method:'POST',headers:request.headers,body:limited}).formData();
    const render=form.get('render'),metal=form.get('metal');
    if(!(render instanceof File)||!render.size)throw new Error('Actual assembly render is required.');
    const layout=VerifiedLayoutSchema.parse(JSON.parse(String(form.get('layout')??'')));
    const editRevision=String(form.get('editRevision')??'');attemptedRevision=editRevision;
    if(layout.jobId!==job.id||layout.analysisRevision!==job.analysisRevision||editRevision!==job.assemblyEditRevision)throw new Error('The design changed during verification. Please verify the latest edit.');
    const round=z.coerce.number().int().min(0).max(3).parse(form.get('round')??0);
    let metalBytes:Buffer;
    if(metal instanceof File&&metal.size)metalBytes=Buffer.from(await metal.arrayBuffer());
    else{
      const expectedHash=z.string().regex(/^[a-f0-9]{64}$/).parse(form.get('metalSha256'));
      const prefix=`assembly-chunks/${job.id}/${editRevision}/${expectedHash}/`;
      const keys=(await listStoreFiles(prefix)).filter(k=>k.endsWith('.bin')).sort();
      let offset=0;const parts:Buffer[]=[];
      for(const key of keys){if(Number(key.split('/').at(-1)!.replace('.bin',''))!==offset)throw new Error('Incomplete metal snapshot');const b=await readStoreFile(key);parts.push(b);offset+=b.length;}
      metalBytes=Buffer.concat(parts);
      if(hash(metalBytes)!==String(form.get('metalSha256')))throw new Error('Metal snapshot checksum mismatch');
    }
    if(metalBytes.length>24*1024*1024||metalBytes.length<20||metalBytes.toString('ascii',0,4)!=='glTF'||metalBytes.readUInt32LE(8)!==metalBytes.length)throw new Error('Invalid current metal snapshot.');
    const group=parseGlbToThreeGroup(metalBytes);
    const {quality,defects}=validatePlacedAssembly(layout.stones,session.analysis,group);
    const renderBytes=await sharp(Buffer.from(await render.arrayBuffer()),{limitInputPixels:10_000_000}).png().toBuffer();
    const inputHash=hash(JSON.stringify(layout)+hash(metalBytes));
    const proofName=`assembly-proof-${job.id}-${inputHash.slice(0,12)}.png`;
    await writeSessionFile(job.sessionId,proofName,renderBytes,'image/png');
    const audit=await auditAssembledRender(await primaryEvidence(session,await readSessionFile(job.sessionId,'reference.png')),renderBytes,{
      category:session.analysis.category,targetScore:9,currentMetalHex:layout.metalHex??'#e4e8ee',gate3Pass:quality.gate3Pass,
      evidenceContext:`Accepted analysis: ${JSON.stringify(session.analysis)}\nExplicit user customization intent (allow only these visual changes): ${layout.intent}\nActual gemstone IDs: ${layout.stones.map(s=>s.id).join(', ')}. Geometry defects: ${defects.join('; ')}.`,
    });
    const baselineRaw=form.get('baseline');
    const baseline=baselineRaw?VerifiedLayoutSchema.parse(JSON.parse(String(baselineRaw))).stones:layout.stones;
    const repairedPlacement=!audit.reachedTarget&&audit.repairDirectives?.route==='gate3_local_repair'
      ?applyRepairDirectivesToPlacement(layout.stones,layout.metalHex??'#e4e8ee',audit.repairDirectives,undefined,0,baseline):null;
    const fresh=await getJob(job.id);
    const latestSession=await getSession(job.sessionId);
    if(fresh.assemblyEditRevision!==editRevision||latestSession.analysisRevision!==layout.analysisRevision)throw new Error('Discarded an audit for a superseded design.');
    const canAcceptBaseline = round >= 3 || !repairedPlacement;
    const passed = (audit.reachedTarget || (canAcceptBaseline && audit.pass)) && quality.gate3Pass && defects.length === 0;
    fresh.gates={...fresh.gates,assembly:{stage:'assembly',status:passed?'passed':'failed',attempt:round+1,maxAttempts:4,score:audit.totalScore,defects:[...defects,...audit.defects,...quality.floatingStoneIds.map(id=>`Unsupported gemstone ${id}`),...quality.overlapPairs.map(p=>`Overlap ${p.join('/')}`)],inputHash,checkedAt:new Date().toISOString(),proofUrl:assetUrl(job.sessionId,proofName),actionTaken:repairedPlacement?.appliedChanges.join('; ')??audit.repairDirectives?.route??'none'}};
    const payload={...audit,pass:passed,reachedTarget:passed,quality,defects:fresh.gates.assembly!.defects,repairedPlacement,inputHash,jobId:job.id};
    await writeSessionFile(job.sessionId,`assembly-audit-${job.id}-${inputHash.slice(0,12)}-${round}.json`,JSON.stringify(payload,null,2),'application/json');
    if(passed){
      await writeSessionFile(job.sessionId,`verified-metal-${job.id}.glb`,metalBytes,'model/gltf-binary');
      await writeSessionFile(job.sessionId,`verified-layout-${job.id}.json`,JSON.stringify(layout),'application/json');
      fresh.verifiedAssemblyHash=inputHash;
    }else delete fresh.verifiedAssemblyHash;
    await saveJob(fresh);
    return Response.json(payload);
  } catch(error){
    if(attemptedJobId){const job=await getJob(attemptedJobId);if(job.assemblyEditRevision===attemptedRevision){delete job.verifiedAssemblyHash;if(job.gates?.assembly)job.gates.assembly.status='inconclusive';await saveJob(job);}}
    return failure(error);
  }
}
