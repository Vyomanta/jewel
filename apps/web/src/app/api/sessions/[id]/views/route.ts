import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {z} from 'zod';
import {getSession,saveSession,sessionDir,assetUrl,hash,readJson,atomicJson} from '@/lib/store';
import {JewelryBlueprintSchema} from '../../../../../../../../packages/blueprint-schema/src/index';
import {StoneSchema} from '@/lib/lab-schema';
import {body,failure} from '@/lib/http';
export const runtime='nodejs';
const schema=z.object({revision:z.string(),proxy:z.string().max(12_000_000),params:z.object({innerDiameter:z.number().positive().max(35),bandWidth:z.number().positive().max(30),bandThickness:z.number().positive().max(15),stoneDiameter:z.number().positive().max(50),setting:z.string(),prongs:z.number().int().min(0).max(12),mounts:z.array(z.object({id:z.string().max(40),cut:StoneSchema.shape.cut,width:z.number().positive().max(50),length:z.number().positive().max(100),x:z.number().min(-50).max(50),z:z.number().min(-50).max(50)})).max(3).optional(),omittedStoneIds:z.array(z.string().max(40)).max(100).optional()}),
  images:z.array(z.object({name:z.enum(['front','side','top','rear','wireframe']),data:z.string().max(3_000_000),camera:z.object({world:z.array(z.number()).length(16),projection:z.array(z.number()).length(16)})})).length(5)});
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){try{
  const session=await getSession((await ctx.params).id),data=schema.parse(await body(request,16*1024*1024));
  if(session.analysis?.category!=='ring')throw new Error('A completed ring analysis is required for proxy views.');
  if(data.revision!==session.analysisRevision)throw new Error('Analysis changed; regenerate these views.');
  if(new Set(data.images.map(i=>i.name)).size!==5)throw new Error('Require front, side, top, rear and wireframe views.');
  const dir=sessionDir(session.id),proxy=Buffer.from(data.proxy,'base64');
  if(proxy.length<20||proxy.toString('ascii',0,4)!=='glTF'||proxy.readUInt32LE(8)!==proxy.length)throw new Error('Invalid proxy GLB.');
  const revision=hash(proxy);await writeFile(path.join(dir,'proxy.glb'),proxy);
  for(const image of data.images){const bytes=Buffer.from(image.data.replace(/^data:image\/png;base64,/,''),'base64');const meta=await sharp(bytes,{limitInputPixels:512*512}).metadata();if(meta.width!==512||meta.height!==512||meta.format!=='png')throw new Error('Views must be 512×512 PNG images.');await writeFile(path.join(dir,`${image.name}.png`),bytes);}
  await writeFile(path.join(dir,'proxy-provenance.json'),JSON.stringify({revision,analysisRevision:data.revision,params:data.params,assumedDimensions:true,knownInnerDiameterMm:session.referenceDiameter,allHiddenGeometry:'inferred',cameraViews:data.images.map(({name,camera})=>({name,camera})),units:'mm; template dimensions are not photo measurements'},null,2));
  session.views=['front','side','top','rear'].map(name=>({name,url:`${assetUrl(session.id,`${name}.png`)}?v=${revision.slice(0,16)}`}));session.proxyRevision=revision;session.proxyParams=data.params;session.proxyUrl=assetUrl(session.id,'proxy.glb');session.wireframeUrl=`${assetUrl(session.id,'wireframe.png')}?v=${revision.slice(0,16)}`;
  const blueprint=JewelryBlueprintSchema.parse(await readJson(path.join(dir,'blueprint.json')));
  blueprint.reconstruction.proxyGenerated=true;blueprint.reconstruction.multiviewReady=true;
  await atomicJson(path.join(dir,'blueprint.json'),blueprint);
  await saveSession(session);return Response.json(session);
}catch(e){return failure(e);}}
