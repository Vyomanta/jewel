import {getSession,saveSession,locked} from '@/lib/store';
import {analyze} from '@/lib/vision';
import {diagrams} from '@/lib/diagrams';
import {failure} from '@/lib/http';
export const runtime='nodejs';
export const maxDuration=180;
export async function POST(_:Request,ctx:{params:Promise<{id:string}>}){try{
  const id=(await ctx.params).id;
  let session=await locked(async()=>{
    const current=await getSession(id);
    if(current.analysis)return current;
    if(current.analysisStatus==='processing')throw new Error('This image is already being analyzed.');
    current.analysisStatus='processing';delete current.analysisError;await saveSession(current);return current;
  });
  if(session.analysis)return Response.json(session);
  try{
    session={...session,...await analyze(session),analysisStatus:'completed'};delete session.analysisError;
    session.diagrams=await diagrams(session);await saveSession(session);return Response.json(session);
  }catch(e){session.analysisStatus='failed';session.analysisError=e instanceof Error?e.message:'Analysis failed';await saveSession(session);throw e;}
}catch(e){return failure(e);}}
