import path from 'node:path';
import {z} from 'zod';
import {SolitaireSchema,initialSolitaire,supportsSolitaire} from '@/lib/solitaire';
import {getJob,getSession,sessionDir,atomicJson,readJson,locked} from '@/lib/store';
import {body,failure} from '@/lib/http';
export const runtime='nodejs';
async function context(id:string){const job=await getJob(id),session=await getSession(job.sessionId);
  if(job.status!=='completed'||!job.modelUrl)throw new Error('Complete a reconstruction before saving a refined preview.');
  if(job.analysisRevision!==session.analysisRevision)throw new Error('The image study changed. Reopen its matching reconstruction.');
  if(!supportsSolitaire(session))throw new Error('The refined preview currently supports one round stone in a bezel setting.');
  return {job,session,file:path.join(sessionDir(session.id),`presentation-${job.id}.json`)};}
export async function GET(_:Request,ctx:{params:Promise<{id:string}>}){try{const {session,file}=await context((await ctx.params).id);let design;
  try{const saved=await readJson<{analysisRevision:string;design:unknown}>(file);if(saved.analysisRevision!==session.analysisRevision)throw new Error('Saved preview belongs to another study revision.');design=SolitaireSchema.parse(saved.design);}
  catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;design=initialSolitaire(session);}
  return Response.json({design},{headers:{'Cache-Control':'no-store'}});
}catch(e){return failure(e);}}
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){try{const input=z.object({analysisRevision:z.string(),design:SolitaireSchema}).parse(await body(request));return await locked(async()=>{
  const {job,session,file}=await context((await ctx.params).id);if(input.analysisRevision!==session.analysisRevision)throw new Error('The study revision changed.');
  await atomicJson(file,{...input,sourceJobId:job.id,provenance:{source:'photo-guided procedural preview',sourceMeshModified:false,physicalScaleKnown:false,manufacturingReady:false}});return Response.json(input);
});}catch(e){return failure(e);}}
