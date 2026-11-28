import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {body,failure} from '@/lib/http';
import {getSession,saveJob,saveSession,sessionDir,publicJob,jobs,locked} from '@/lib/store';
import {StoneSchema,type Job} from '@/lib/lab-schema';
import {maskIssue} from '@/lib/mask-quality';
import {buildSemimountPrompt} from '@/lib/vision/semimount';
import {generateFluxSemimountPrompt,sanitizeFluxPrompt} from '@/lib/vision/flux-prompt';
export const runtime='nodejs';
const schema=z.object({mode:z.enum(['single','stochastic','multidiffusion']),reviewed:z.literal(true),useSemimount:z.boolean().optional(),generateOpenSourceSemimount:z.boolean().optional(),semimountOnly:z.boolean().optional(),semimountHint:z.string().max(400).optional(),semimountPrompt:z.string().max(1600).optional(),maskInset:z.number().min(0).max(0.35),stones:z.array(StoneSchema).max(300)});
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){try{
  const session=await getSession((await ctx.params).id),data=schema.parse(await body(request));
  if(!session.analysis||!session.analysisRevision)throw new Error('Analyze the uploaded image first.');
  const generateOpenSourceSemimount=Boolean(data.generateOpenSourceSemimount);
  const useSemimount=Boolean(data.useSemimount&&session.semimountUrl)&&!generateOpenSourceSemimount;
  if(data.mode==='single'&&!useSemimount&&!generateOpenSourceSemimount)for(const stone of data.stones){const issue=maskIssue(stone);if(issue)throw new Error(issue);}
  const ids=new Set(session.analysis.stones.map(s=>s.id));
  if(new Set(data.stones.map(s=>s.id)).size!==data.stones.length||data.stones.some(s=>!ids.has(s.id)))throw new Error('Mask corrections must refer to detected gemstone IDs.');
  if(!session.analysis.quality.suitable)throw new Error('The photograph was assessed as unsuitable. Use a clearer photograph.');
  if(session.analysis.category!=='ring')throw new Error('This initial 3D reconstruction test supports rings. Diagrams remain available for this jewelry category.');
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
        const dir=sessionDir(session.id);
        const refPng=await readFile(path.join(dir,'reference.png'));
        const generated=await generateFluxSemimountPrompt(refPng,{analysis:session.analysis,...(data.semimountHint?{userHint:data.semimountHint}:{})});
        semimountPrompt=generated.prompt;
        fluxModelId=generated.recommendedFluxModel;
        await writeFile(path.join(dir,'flux-prompt.json'),JSON.stringify({...generated,hint:data.semimountHint??null,createdAt:new Date().toISOString()},null,2));
        await saveSession({...session,fluxSemimountPrompt:generated.prompt,fluxSemimountPromptModel:generated.usage.model});
      }catch{
        semimountPrompt=buildSemimountPrompt(session.analysis,data.semimountHint);
      }
    }
    if(!fluxModelId){
      try{
        const savedMeta=JSON.parse(await readFile(path.join(sessionDir(session.id),'flux-prompt.json'),'utf-8')) as {recommendedFluxModel?:string};
        if(savedMeta.recommendedFluxModel)fluxModelId=savedMeta.recommendedFluxModel;
      }catch{}
    }
  }
  const job:Job={id:randomUUID(),sessionId:session.id,analysisRevision:session.analysisRevision,useSemimount,generateOpenSourceSemimount,...(data.semimountOnly?{semimountOnly:true}:{}),...(semimountPrompt?{semimountPrompt}:{}),...(fluxModelId?{fluxModelId}:{}),status:'queued',mode:data.mode,createdAt:new Date().toISOString(),maskInset:data.maskInset,stones:data.stones,stage:generateOpenSourceSemimount?'Queued for Colab L4 (Vision prompt → FLUX.2 semi-mount → TRELLIS.2)':useSemimount?'Waiting for Colab L4 (hollow semi-mount)':'Waiting for the Colab Run cell'};
  return await locked(async()=>{if((await jobs()).some(j=>j.sessionId===session.id&&['queued','processing'].includes(j.status)))throw new Error('This session already has a queued or running reconstruction.');await saveJob(job);return Response.json(publicJob(job),{status:202});});
}catch(e){return failure(e);}}
