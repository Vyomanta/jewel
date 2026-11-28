import {readStoreFile} from '@/lib/store';
export const runtime='nodejs';
export async function GET(){
  try{const state=JSON.parse((await readStoreFile('relay-status.json')).toString('utf8'));
    const fresh=typeof state.updatedAt==='number'&&Date.now()/1000-state.updatedAt<45;
    return Response.json({phase:fresh?state.phase:'offline',message:fresh?state.message:'Colab relay is not connected.',mode:fresh?state.mode:null,scope:fresh?state.scope:null},{headers:{'Cache-Control':'no-store'}});
  }catch{return Response.json({phase:'offline',message:'Run the Colab L4 worker cell to connect.'},{headers:{'Cache-Control':'no-store'}});}
}
