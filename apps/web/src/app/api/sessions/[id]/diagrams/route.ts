import {getSession,saveSession,locked} from '@/lib/store';
import {diagrams} from '@/lib/diagrams';
import {failure} from '@/lib/http';
export const runtime='nodejs';
export async function POST(_:Request,ctx:{params:Promise<{id:string}>}){try{
  const id=(await ctx.params).id;
  return await locked(async()=>{
    const session=await getSession(id);if(!session.analysis)throw new Error('Complete the image study first.');
    session.diagrams=await diagrams(session);await saveSession(session);return Response.json(session);
  });
}catch(e){return failure(e);}}
