import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {z} from 'zod';
import {body,failure,HttpError} from '@/lib/http';
import {assetUrl,getJob,getSession,hash,jobs,locked,publicJob,readSessionFile,saveJob,saveSession,writeSessionFile} from '@/lib/store';
import {recoverableSemimountAttempt} from '@/lib/relay-queue';
import {repairResidualStones} from '@/lib/vision/repair-semimount';
import {requireGate} from '@/lib/pipeline';
import type {Job} from '@/lib/lab-schema';
export const runtime='nodejs';
export const maxDuration=300;
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){
  try{
    const data=z.object({stage:z.enum(['semimount','residuals','approve_semimount']).optional(),feedback:z.string().max(1400).optional()}).parse(await body(request));
    if(data.stage==='residuals'){
      const job=await repairResidualStones((await ctx.params).id);
      return Response.json(publicJob(job),{status:job.status==='queued'?202:200});
    }
    return await locked(async()=>{
      const previous=await getJob((await ctx.params).id),session=await getSession(previous.sessionId);
      requireGate(session.analysisGate,'Step 2 analysis',session.analysisRevision);
      if(data.stage==='approve_semimount'){
        if(previous.analysisRevision!==session.analysisRevision)throw new HttpError('The analysis changed. Start a reconstruction for the current design.',409);
        if(previous.status!=='failed')throw new HttpError('Only a failed job with a saved Step 3 proof image can be manually approved.',409);
        if((await jobs()).some(j=>j.sessionId===session.id&&['queued','processing'].includes(j.status)))throw new HttpError('A reconstruction is already queued for this image.',409);
        const gate=previous.gates?.semimount;
        if(!gate?.proofUrl)throw new HttpError('This job has no saved Step 3 semi-mount proof image to approve.',409);
        const proofFile=decodeURIComponent(gate.proofUrl.split('/').pop()?.split('?')[0]??'');
        if(!proofFile.startsWith(`semimount-proof-${previous.id}-`)||!/^semimount-proof-[a-f0-9-]{36}-[1-5]\.png$/.test(proofFile))
          throw new HttpError('Saved Step 3 proof file name is invalid.',400);
        const proofBytes=await readSessionFile(session.id,proofFile);
        const meta=await sharp(proofBytes,{limitInputPixels:25_000_000}).metadata().catch(()=>null);
        if(meta?.format!=='png')throw new HttpError('Saved Step 3 proof is not a readable PNG.',422);
        const digest=hash(proofBytes);
        if(gate.inputHash&&gate.inputHash!==digest)throw new HttpError('Saved Step 3 proof checksum changed. Refresh and inspect the current image.',409);
        const rev=digest.slice(0,16);
        const semimountName=`semimount-${rev}.png`;
        await writeSessionFile(session.id,`accepted-semimount-${previous.id}.png`,proofBytes,'image/png');
        await writeSessionFile(session.id,semimountName,proofBytes,'image/png');
        await writeSessionFile(session.id,'semimount.png',proofBytes,'image/png');
        const approvedAt=new Date().toISOString();
        const alreadyPassed=gate.status==='passed';
        if(!alreadyPassed){
          previous.manualSemimountApproval={
            approvedAt,
            sourceAttempt:gate.attempt,
            originalScore:gate.score,
            inputHash:digest,
            proofUrl:gate.proofUrl,
          };
        }
        previous.gates={
          ...previous.gates,
          semimount:{
            ...gate,
            status:'passed',
            inputHash:digest,
            checkedAt:alreadyPassed?gate.checkedAt:approvedAt,
            actionTaken:alreadyPassed?(gate.actionTaken??`Resumed Gate 3 from approved Gate 2 metal image (${gate.score ?? 'n/a'}/10)`):`Manually approved by jeweler from proof ${gate.attempt} (original AI score: ${gate.score ?? 'n/a'}/10)`,
          },
        };
        previous.useSemimount=true;
        previous.semimountInputHash=digest;
        previous.generateOpenSourceSemimount=false;
        delete previous.resumeSemimountAttempt;
        previous.status='queued';
        previous.stage=alreadyPassed?'Resuming Gate 3 TRELLIS.2 from approved Gate 2 metal image':'Manually approved metal proof — queued for TRELLIS.2 3D on Colab L4';
        delete previous.error;delete previous.startedAt;delete previous.finishedAt;delete previous.leaseId;
        await saveJob(previous);
        await saveSession({
          ...session,
          semimountUrl:assetUrl(session.id,semimountName),
          semimountModel:alreadyPassed?(session.semimountModel??'FLUX.2 semi-mount (Gate 2 approved)'):'FLUX.2 semi-mount (manually approved by jeweler)',
          semimountRevision:rev,
          semimountSelectedAt:approvedAt,
        });
        return Response.json(publicJob(previous),{status:202});
      }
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
