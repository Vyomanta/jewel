import path from 'node:path';
import {readSessionFile} from '@/lib/store';
import {failure} from '@/lib/http';
export const runtime='nodejs';
export async function GET(request:Request,ctx:{params:Promise<{id:string;name:string}>}){try{
  const {id,name}=await ctx.params;if(!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|svg|json|glb|zip|3dm|stl|step)$/.test(name))throw new Error('Invalid artifact name.');
  const data=await readSessionFile(id,name);const ext=path.extname(name);
  const types:Record<string,string>={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.json':'application/json','.glb':'model/gltf-binary','.zip':'application/zip','.3dm':'application/octet-stream','.stl':'model/stl','.step':'application/step'};
  const headers:Record<string,string>={'Content-Type':types[ext]??'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox"};
  if(new URL(request.url).searchParams.has('download'))headers['Content-Disposition']=`attachment; filename="${name}"`;
  return new Response(new Uint8Array(data),{headers});
}catch(e){return failure(e);}}
