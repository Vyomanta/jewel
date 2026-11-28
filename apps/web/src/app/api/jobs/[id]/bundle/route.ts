import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {zipSync,strToU8} from 'fflate';
import {getJob,getSession,saveJob,locked,sessionDir} from '@/lib/store';
import {failure} from '@/lib/http';
export const runtime='nodejs';
export async function GET(_:Request,ctx:{params:Promise<{id:string}>}){try{return await locked(async()=>{
  const job=await getJob((await ctx.params).id),session=await getSession(job.sessionId);
  if(job.status!=='queued'||session.analysisRevision!==job.analysisRevision)throw new Error('Only a queued test with its current analysis can be bundled.');
  job.leaseId??=randomUUID();job.stage='Bundle ready — run in Colab, then import the result ZIP';await saveJob(job);
  const directory=sessionDir(job.sessionId),views=job.mode==='single'?[]:await Promise.all(['front','side','top','rear'].map(async name=>({name,data:(await readFile(path.join(directory,`${name}.png`))).toString('base64')})));
  const payload={version:1,job:{...job,original:(await readFile(path.join(directory,'reference.png'))).toString('base64'),views,proxyRevision:session.proxyRevision??null}};
  const zip=zipSync({'payload.json':strToU8(JSON.stringify(payload))});
  return new Response(zip,{headers:{'Content-Type':'application/zip','Content-Disposition':`attachment; filename="jewelry-test-${job.id}.zip"`,'Cache-Control':'no-store'}});
});}catch(e){return failure(e);}}
