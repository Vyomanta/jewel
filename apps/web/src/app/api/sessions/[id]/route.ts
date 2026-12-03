import {z} from 'zod';
import {getSession,saveSession,writeSessionFile,jobs,publicJob,hash} from '@/lib/store';
import {body,failure} from '@/lib/http';
import {JewelryCategorySchema} from '@/lib/lab-schema';

export async function GET(_:Request,ctx:{params:Promise<{id:string}>}){try{const session=await getSession((await ctx.params).id);const latest=(await jobs()).filter(j=>j.sessionId===session.id&&j.analysisRevision===session.analysisRevision&&(!session.semimountSelectedAt||j.createdAt>=session.semimountSelectedAt)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];return Response.json({...session,...latest?{latestJob:publicJob(latest)}:{}},{headers:{'Cache-Control':'no-store'}});}catch(e){return failure(e);}}

const PatchSchema=z.object({
  category:JewelryCategorySchema.optional(),
  targetDimensionMm:z.number().min(4).max(500).nullable().optional(),
  targetMetal:z.string().min(2).max(60).optional(),
});

export async function PATCH(request:Request,ctx:{params:Promise<{id:string}>}){try{
  const session=await getSession((await ctx.params).id);
  const data=PatchSchema.parse(await body(request));
  const next={...session};
  if(data.targetDimensionMm!==undefined)next.targetDimensionMm=data.targetDimensionMm;
  if(data.targetMetal!==undefined)next.targetMetal=data.targetMetal;
  if(data.category&&next.analysis){
    next.analysis={...next.analysis,category:data.category};
    next.analysisRevision=hash(JSON.stringify(next.analysis));
    await writeSessionFile(session.id,'analysis.json',JSON.stringify(next.analysis,null,2),'application/json');
  }
  await saveSession(next);
  return Response.json(next);
}catch(e){return failure(e);}}
