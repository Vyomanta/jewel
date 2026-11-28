import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {root} from '@/lib/store';
export const runtime='nodejs';
export async function GET(){try{
  const state=JSON.parse(await readFile(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ root,'relay-status.json'),'utf8'));
  if(!['connecting','ready','processing'].includes(state.phase)||Date.now()/1000-state.updatedAt>45)throw new Error('Start the automatic relay with npm run colab first.');
  const connection=JSON.parse(await readFile(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ root,'../colab-relay/connection.json'),'utf8'));
  const url=new URL(connection.url);
  if(url.protocol!=='https:'||url.hostname!=='colab.research.google.com'||!url.pathname.startsWith('/drive/'))throw new Error('Invalid notebook connection.');
  return new Response(null,{status:302,headers:{Location:url.toString(),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
}catch(e){return Response.json({error:e instanceof Error?e.message:'The relay is not connected.'},{status:409,headers:{'Cache-Control':'no-store'}});}}
