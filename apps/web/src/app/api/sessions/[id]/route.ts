import {getSession,jobs,publicJob} from '@/lib/store';
import {failure} from '@/lib/http';
export async function GET(_:Request,ctx:{params:Promise<{id:string}>}){try{const session=await getSession((await ctx.params).id);const latest=(await jobs()).filter(j=>j.sessionId===session.id&&j.analysisRevision===session.analysisRevision).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];return Response.json({...session,...latest?{latestJob:publicJob(latest)}:{}},{headers:{'Cache-Control':'no-store'}});}catch(e){return failure(e);}}
