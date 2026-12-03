import {requireGate} from '@/lib/pipeline';
import {verifyAnalysis,analysisOverlay} from '@/lib/vision/stage-verify';
import {hash} from '@/lib/store';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {body,failure,HttpError} from '@/lib/http';
import {getSession,saveJob,saveSession,publicJob,jobs,locked,readSessionFile,writeSessionFile} from '@/lib/store';
import {StoneSchema,type Job} from '@/lib/lab-schema';
import {maskIssue} from '@/lib/mask-quality';
import {buildSemimountPrompt} from '@/lib/vision/semimount';
import {generateFluxSemimountPrompt,sanitizeFluxPrompt} from '@/lib/vision/flux-prompt';
export const runtime='nodejs';
const schema=z.object({mode:z.enum(['single','stochastic','multidiffusion']),reviewed:z.literal(true),useSemimount:z.boolean().optional(),semimountRevision:z.string().regex(/^[a-f0-9]{16}$/).optional(),generateOpenSourceSemimount:z.boolean().optional(),semimountOnly:z.boolean().optional(),semimountHint:z.string().max(400).optional(),semimountPrompt:z.string().max(1600).optional(),maskInset:z.number().min(0).max(0.35),stones:z.array(StoneSchema).max(300)});
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){try{
  const session=await getSession((await ctx.params).id),data=schema.parse(await body(request));
  if(!session.analysis||!session.analysisRevision)throw new Error('Analyze the uploaded image first.');
  if(session.analysisGate?.status!=='passed'||session.analysisGate.inputHash!==session.analysisRevision){
    const original=await readSessionFile(session.id,'reference.png');
    const overlay=await analysisOverlay(original,session.analysis);
    const verdict=await verifyAnalysis(original,overlay,session.analysis);
    session.analysisGate={stage:'analysis',status:verdict.pass?'passed':'failed',attempt:1,maxAttempts:3,score:verdict.totalScore,defects:verdict.defects,inputHash:session.analysisRevision,checkedAt:new Date().toISOString(),actionTaken:verdict.correction};
    await saveSession(session);
  }
  requireGate(session.analysisGate,'Step 2 analysis',session.analysisRevision);
  const generateOpenSourceSemimount=Boolean(data.generateOpenSourceSemimount);
  const useSemimount=Boolean(data.useSemimount)&&!generateOpenSourceSemimount;
  let semimountInputHash:string|undefined;
  if(useSemimount){
    if(data.mode!=='single'||!session.semimountUrl||data.semimountRevision&&data.semimountRevision!==session.semimountRevision)
      throw new HttpError('The selected metal image changed or is unavailable. Refresh the study.',409);
    const filename=session.semimountUrl.split('/').pop()!;
    if(!/^(?:semimount(?:-[a-f0-9]{16})?|processed-[a-f0-9-]{36})\.png$/.test(filename))
      throw new HttpError('The selected metal image is unavailable. Upload it again.',409);
    const image=await readSessionFile(session.id,filename);
    semimountInputHash=hash(image);
    if(session.semimountRevision && !semimountInputHash.startsWith(session.semimountRevision))
      throw new HttpError('The selected metal image has changed. Refresh the study.',409);
    await writeSessionFile(session.id,`semimount-${semimountInputHash.slice(0,16)}.png`,image,'image/png');
  }
  if(data.mode==='single'&&!useSemimount&&!generateOpenSourceSemimount)for(const stone of data.stones){const issue=maskIssue(stone);if(issue)throw new Error(issue);}
  const ids=new Set(session.analysis.stones.map(s=>s.id));
  if(new Set(data.stones.map(s=>s.id)).size!==data.stones.length||data.stones.some(s=>!ids.has(s.id)))throw new Error('Mask corrections must refer to detected gemstone IDs.');
  if(!session.analysis.quality.suitable)throw new Error('The photograph was assessed as unsuitable. Use a clearer photograph.');
  const subType=session.analysis.jewelry?.subType;
  const primaryCropBox=session.analysis.jewelry?.hasPairedItem?(session.analysis.photoContext?.ringBox??null):null;
  if(data.mode!=='single'&&(!session.views||!session.proxyRevision))throw new Error('Generate the shared-proxy views first.');
  let semimountPrompt:string|undefined;
  let fluxModelId:string|undefined;
  if(generateOpenSourceSemimount){
    if(data.semimountPrompt&&data.semimountPrompt.trim().length>=20){
      semimountPrompt=sanitizeFluxPrompt(data.semimountPrompt);
    }else if(session.fluxSemimountPrompt&&!data.semimountHint){
      semimountPrompt=sanitizeFluxPrompt(session.fluxSemimountPrompt);
    }else{
      try{
        const refPng=await readSessionFile(session.id,'reference.png');
        const generated=await generateFluxSemimountPrompt(refPng,{analysis:session.analysis,...(data.semimountHint?{userHint:data.semimountHint}:{})});
        semimountPrompt=generated.prompt;
        fluxModelId=generated.recommendedFluxModel;
        await writeSessionFile(session.id,'flux-prompt.json',JSON.stringify({...generated,hint:data.semimountHint??null,createdAt:new Date().toISOString()},null,2),'application/json');
        await saveSession({...session,fluxSemimountPrompt:generated.prompt,fluxSemimountPromptModel:generated.usage.model});
      }catch{
        semimountPrompt=buildSemimountPrompt(session.analysis,data.semimountHint);
      }
    }
    if(!fluxModelId){
      try{
        const savedMeta=JSON.parse((await readSessionFile(session.id,'flux-prompt.json')).toString('utf-8')) as {recommendedFluxModel?:string};
        if(savedMeta.recommendedFluxModel)fluxModelId=savedMeta.recommendedFluxModel;
      }catch{}
    }
  }
  const job:Job={gates:{analysis:session.analysisGate},id:randomUUID(),sessionId:session.id,analysisRevision:session.analysisRevision,category:session.analysis.category,...(subType?{subType}:{}),...(primaryCropBox?{primaryCropBox}:{}),enableMeshGate:true,useSemimount,...(semimountInputHash?{semimountInputHash}:{}),generateOpenSourceSemimount,...(data.semimountOnly?{semimountOnly:true}:{}),...(semimountPrompt?{semimountPrompt}:{}),...(fluxModelId?{fluxModelId}:{}),status:'queued',mode:data.mode,createdAt:new Date().toISOString(),maskInset:data.maskInset,stones:data.stones,stage:generateOpenSourceSemimount?'Queued for Colab L4 (Vision prompt → FLUX.2 semi-mount → TRELLIS.2)':useSemimount?'Waiting for Colab L4 (hollow semi-mount)':'Waiting for the Colab Run cell'};
  return await locked(async()=>{if((await jobs()).some(j=>j.sessionId===session.id&&['queued','processing'].includes(j.status)))throw new Error('This session already has a queued or running reconstruction.');await saveJob(job);return Response.json(publicJob(job),{status:202});});
}catch(e){return failure(e);}}
