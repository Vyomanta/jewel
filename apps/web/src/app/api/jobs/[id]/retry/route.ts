import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {body,failure} from '@/lib/http';
import {getJob,getSession,jobs,locked,saveJob,publicJob} from '@/lib/store';
import {recoverableSemimountAttempt} from '@/lib/relay-queue';
import {repairResidualStones} from '@/lib/vision/repair-semimount';
import {requireGate} from '@/lib/pipeline';
import type {Job} from '@/lib/lab-schema';
export const runtime='nodejs';
export const maxDuration=300;
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){
  try{
    const data=z.object({stage:z.enum(['semimount','residuals']).optional(),feedback:z.string().max(1400).optional()}).parse(await body(request));
    if(data.stage==='residuals'){
      const job=await repairResidualStones((await ctx.params).id);
      return Response.json(publicJob(job),{status:job.status==='queued'?202:200});
    }
    return await locked(async()=>{
      const previous=await getJob((await ctx.params).id),session=await getSession(previous.sessionId);
      requireGate(session.analysisGate,'Step 2 analysis',session.analysisRevision);
      if(data.stage==='semimount'){
        if(previous.analysisRevision!==session.analysisRevision)throw new Error('The analysis changed. Start a reconstruction for the current design.');
        const attempt=recoverableSemimountAttempt(previous);
        if(!attempt)throw new Error('This job has no interrupted semi-mount verification to resume.');
        if((await jobs()).some(j=>j.sessionId===session.id&&['queued','processing'].includes(j.status)))throw new Error('A reconstruction is already queued for this image.');
        previous.resumeSemimountAttempt=attempt;
        if(previous.gates?.semimount?.status==='checking')previous.gates.semimount.status='inconclusive';
        previous.semimountRecoveryCount=(previous.semimountRecoveryCount??0)+1;
        previous.status='queued';previous.stage='Waiting for the updated Colab worker to resume semi-mount verification.';
        delete previous.error;delete previous.startedAt;delete previous.finishedAt;delete previous.leaseId;
        await saveJob(previous);return Response.json(publicJob(previous),{status:202});
      }
      if((previous.recoveryCount??0)>=2)throw new Error('Automatic upstream recovery limit reached. Supply another photograph or review the design.');
      if((await jobs()).some(j=>j.sessionId===session.id&&['queued','processing'].includes(j.status)))throw new Error('A reconstruction is already queued for this image.');
      const job:Job={id:randomUUID(),sessionId:session.id,analysisRevision:session.analysisRevision!,category:session.analysis!.category,
        subType:session.analysis!.jewelry?.subType??'',gates:{analysis:session.analysisGate!},recoveryCount:(previous.recoveryCount??0)+1,
        generateOpenSourceSemimount:true,enableMeshGate:true,status:'queued',mode:'single',createdAt:new Date().toISOString(),maskInset:previous.maskInset,stones:session.analysis!.stones,
        semimountPrompt:data.feedback||previous.semimountPrompt||session.fluxSemimountPrompt||'',stage:'Upstream recovery queued from assembly diagnosis'};
      await saveJob(job);return Response.json(publicJob(job),{status:202});
    });
  }catch(e){return failure(e);}
}
