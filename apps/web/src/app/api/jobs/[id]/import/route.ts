import {writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {unzipSync,strFromU8} from 'fflate';
import {z} from 'zod';
import sharp from 'sharp';
import {rawBody,failure} from '@/lib/http';
import {assetUrl,getJob,getSession,hash,locked,saveJob,sessionDir,publicJob} from '@/lib/store';
export const runtime='nodejs';
const resultSchema=z.object({version:z.literal(1),jobId:z.string().uuid(),sessionId:z.string().uuid(),analysisRevision:z.string(),leaseId:z.string().uuid(),modelSha256:z.string().regex(/^[a-f0-9]{64}$/),report:z.object({status:z.literal('completed'),sourceCommit:z.literal('193e0502b5cb3eb5997ec457d5340e95d09b158e'),checkpointRevision:z.literal('25e0d31ffbebe4b5a97464dd851910efc3002d96'),mode:z.enum(['single','stochastic','multidiffusion']),inputSha256:z.string(),vertices:z.number().int().positive(),faces:z.number().int().positive(),glbReloaded:z.literal(true)}).passthrough()});
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){try{
  const bytes=await rawBody(request,40*1024*1024),form=await new Request(request.url,{method:'POST',headers:request.headers,body:bytes}).formData(),file=form.get('result');
  if(!(file instanceof File))throw new Error('Choose the result ZIP downloaded from Colab.');
  const allowed:Record<string,number>={'result.json':200000,'metal.glb':30*1024*1024,'processed.png':3*1024*1024};
  const extracted=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:f=>!!allowed[f.name]&&f.originalSize<=allowed[f.name]!});
  if(!extracted['result.json']||!extracted['metal.glb'])throw new Error('This is not a complete Jewelry Image Lab result ZIP.');
  const result=resultSchema.parse(JSON.parse(strFromU8(extracted['result.json']))),id=(await ctx.params).id,model=Buffer.from(extracted['metal.glb']);
  return await locked(async()=>{
    const job=await getJob(id),session=await getSession(job.sessionId);
    if(job.status!=='queued'||result.jobId!==id||result.sessionId!==session.id||result.leaseId!==job.leaseId||result.analysisRevision!==job.analysisRevision||session.analysisRevision!==job.analysisRevision||result.report.mode!==job.mode)throw new Error('This result belongs to another, cancelled or outdated test.');
    const reference=await readFile(path.join(sessionDir(session.id),'reference.png'));
    if(result.report.inputSha256!==hash(reference)||hash(model)!==result.modelSha256)throw new Error('The result does not match this photograph or its GLB checksum.');
    if(model.length<20||model.toString('ascii',0,4)!=='glTF'||model.readUInt32LE(4)!==2||model.readUInt32LE(8)!==model.length)throw new Error('Invalid GLB container.');
    const name=`metal-${id}.glb`;await writeFile(path.join(sessionDir(session.id),name),model);
    if(extracted['processed.png'])await sharp(extracted['processed.png'],{limitInputPixels:2_000_000}).png().toFile(path.join(sessionDir(session.id),`processed-${id}.png`));
    const report={...result.report,jobId:id,analysisRevision:job.analysisRevision,modelSha256:result.modelSha256,transfer:'explicit Colab result-bundle import'};
    await writeFile(path.join(sessionDir(session.id),`report-${id}.json`),JSON.stringify(report,null,2));
    job.status='failed';job.error='Imported legacy mesh preserved, but stage verification is missing. Re-run with the current verified Colab worker before assembly or CAD export.';job.modelUrl=assetUrl(session.id,name);job.report=report;job.finishedAt=new Date().toISOString();job.stage='Legacy mesh preserved — verification required';await saveJob(job);
    return Response.json(publicJob(job));
  });
}catch(e){return failure(e);}}
