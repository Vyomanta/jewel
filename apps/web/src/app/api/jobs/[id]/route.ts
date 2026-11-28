import {getJob,saveJob,publicJob,locked} from '@/lib/store';
import {failure} from '@/lib/http';
export async function GET(_:Request,ctx:{params:Promise<{id:string}>}){try{
  const job=await getJob((await ctx.params).id);
  if(job.status==='processing'&&job.startedAt&&Date.now()-Date.parse(job.startedAt)>1200000){job.status='failed';job.error='Colab job exceeded its 20-minute deadline. Check the notebook before retrying.';await saveJob(job);}
  return Response.json(publicJob(job),{headers:{'Cache-Control':'no-store'}});
}catch(e){return failure(e);}}
export async function POST(_:Request,ctx:{params:Promise<{id:string}>}){try{return await locked(async()=>{const job=await getJob((await ctx.params).id);if(['queued','processing'].includes(job.status)){job.status='cancelled';job.stage='Cancelled. Colab stops at its next status check; you can also interrupt its cell.';job.finishedAt=new Date().toISOString();await saveJob(job);}return Response.json(publicJob(job));});}catch(e){return failure(e);}}
