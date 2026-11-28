import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {root} from '@/lib/store';
export const runtime='nodejs';
export async function GET(){
  try{const state=JSON.parse(await readFile(path.join(root,'relay-status.json'),'utf8'));
    const fresh=typeof state.updatedAt==='number'&&Date.now()/1000-state.updatedAt<45;
    return Response.json({phase:fresh?state.phase:'offline',message:fresh?state.message:'Colab relay is not connected.',mode:fresh?state.mode:null,scope:fresh?state.scope:null},{headers:{'Cache-Control':'no-store'}});
  }catch{return Response.json({phase:'offline',message:'Run the fresh-start notebook, then connect the local relay.'},{headers:{'Cache-Control':'no-store'}});}
}
