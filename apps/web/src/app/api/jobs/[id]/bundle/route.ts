import {randomUUID} from 'node:crypto';
import {zipSync,strToU8} from 'fflate';
import {getJob,getSession,saveJob,locked,hash,readSessionFile} from '@/lib/store';
import {failure} from '@/lib/http';
export const runtime='nodejs';
export async function GET(_:Request,ctx:{params:Promise<{id:string}>}){try{return await locked(async()=>{
  const job=await getJob((await ctx.params).id),session=await getSession(job.sessionId);
  if(job.status!=='queued'||session.analysisRevision!==job.analysisRevision)throw new Error('Only a queued test with its current analysis can be bundled.');
  const repaired=job.residualRepair?.status==='passed';
  const metalInput=repaired || job.useSemimount;
  const digest=repaired?job.gates?.semimount?.inputHash:job.semimountInputHash;
  const file=repaired?`accepted-semimount-${job.id}.png`:metalInput?(digest?`semimount-${digest.slice(0,16)}.png`:'semimount.png'):'reference.png';
  const input=await readSessionFile(session.id,file);
  if((repaired&&!digest)||(digest&&hash(input)!==digest))throw new Error('The selected metal image has changed. Refresh the study.');
  const views=job.mode==='single'?[]:await Promise.all(['front','side','top','rear'].map(async name=>({name,data:(await readSessionFile(session.id,`${name}.png`)).toString('base64')})));
  job.leaseId??=randomUUID();job.stage='Bundle ready — run in Colab, then import the result ZIP';await saveJob(job);
  const payload={version:1,job:{...job,...(metalInput?{primaryCropBox:null,isSemimount:true,useSemimount:true,generateOpenSourceSemimount:false}:{}),original:input.toString('base64'),views,proxyRevision:session.proxyRevision??null}};
  const zip=zipSync({'payload.json':strToU8(JSON.stringify(payload))});
  return new Response(zip,{headers:{'Content-Type':'application/zip','Content-Disposition':`attachment; filename="jewelry-test-${job.id}.zip"`,'Cache-Control':'no-store'}});
});}catch(e){return failure(e);}}
