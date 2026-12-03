import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {AssemblySchema,initialAssembly} from '@/lib/assembly';
import {getJob,getSession,sessionDir,atomicJson,locked,readSessionFile,saveJob} from '@/lib/store';
import {body,failure} from '@/lib/http';
export const runtime='nodejs';
async function context(id:string){const job=await getJob(id),session=await getSession(job.sessionId);if(job.status!=='completed'||!job.modelUrl)throw new Error('Generate a metal mesh before assembling gemstones.');if(session.analysisRevision!==job.analysisRevision)throw new Error('The image study changed; generate a fresh metal mesh.');return {job,session,file:path.join(sessionDir(session.id),`assembly-${job.id}.json`)};}
export async function GET(_:Request,ctx:{params:Promise<{id:string}>}){try{
  const {job,session,file}=await context((await ctx.params).id);let assembly;
  try{assembly=AssemblySchema.parse(JSON.parse((await readSessionFile(session.id,`assembly-${job.id}.json`)).toString('utf8')));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;assembly=initialAssembly(session,job.id);}
  return Response.json(assembly,{headers:{'Cache-Control':'no-store'}});
}catch(e){return failure(e);}}
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){try{return await locked(async()=>{
  const {job,session,file}=await context((await ctx.params).id),assembly=AssemblySchema.parse(await body(request));
  if(assembly.jobId!==job.id||assembly.analysisRevision!==job.analysisRevision)throw new Error('Assembly belongs to another reconstruction revision.');
  const expected=session.analysis?.stones??[];
  if(assembly.stones.length!==expected.length||new Set(assembly.stones.map(s=>s.id)).size!==expected.length||assembly.stones.some(s=>!expected.some(e=>e.id===s.id)))throw new Error('Assembly must retain each reviewed gemstone ID exactly once.');
  await atomicJson(file,{...assembly,provenance:{physicalScaleKnown:false,registration:'manual or inferred; no calibrated photo-to-mesh alignment',units:'relative to largest raw-metal extent',manufacturingReady:false}});
  delete job.verifiedAssemblyHash;delete job.cadPackageUrl;job.assemblyEditRevision=crypto.randomUUID();if(job.gates?.assembly)job.gates.assembly.status='stale';await saveJob(job);
  return Response.json(assembly);
});}catch(e){return failure(e);}}
