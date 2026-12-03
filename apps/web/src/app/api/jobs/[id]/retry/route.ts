import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {body,failure} from '@/lib/http';
import {getJob,getSession,jobs,locked,saveJob,publicJob} from '@/lib/store';
import {requireGate} from '@/lib/pipeline';
import type {Job} from '@/lib/lab-schema';
export const runtime='nodejs';
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){
  try{
    const data=z.object({feedback:z.string().max(1400).optional()}).parse(await body(request));
    return await locked(async()=>{
      const previous=await getJob((await ctx.params).id),session=await getSession(previous.sessionId);
      requireGate(session.analysisGate,'Step 2 analysis',session.analysisRevision);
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
