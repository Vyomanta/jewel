import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {assetUrl,hash,saveSession,sessionDir} from '@/lib/store';
import {failure,rawBody} from '@/lib/http';
import type {LabSession} from '@/lib/lab-schema';
export const runtime='nodejs';
export async function POST(request:Request){try{
  if(Number(request.headers.get('content-length')??0)>11*1024*1024)throw new Error('Image upload must be under 10 MB.');
  const limited=await rawBody(request,11*1024*1024);
  const data=await new Request(request.url,{method:'POST',headers:request.headers,body:limited}).formData(),file=data.get('image');
  if(!(file instanceof File)||file.size===0||file.size>10*1024*1024)throw new Error('Choose a JPEG, PNG or WebP under 10 MB.');
  const bytes=Buffer.from(await file.arrayBuffer());
  const meta=await sharp(bytes,{limitInputPixels:25_000_000}).metadata();
  if(!['jpeg','png','webp'].includes(meta.format??'')||(meta.pages??1)>1)throw new Error('Use a still JPEG, PNG or WebP photograph.');
  const refValue=String(data.get('referenceDiameter')??'').trim();
  const ringSizeValue=String(data.get('ringSizeUs')??'').trim();
  const targetMetal=String(data.get('targetMetal')??'').trim()||null;
  const ringSizeUs=ringSizeValue?Number(ringSizeValue):null;
  const referenceDiameter=refValue?Number(refValue):(ringSizeUs!==null&&Number.isFinite(ringSizeUs)?Number((11.63+0.8128*Math.max(3,Math.min(15,ringSizeUs))).toFixed(2)):null);
  if(referenceDiameter!==null&&(!Number.isFinite(referenceDiameter)||referenceDiameter<8||referenceDiameter>35))throw new Error('Known inner diameter must be between 8 and 35 mm, or left blank.');
  const id=randomUUID(),dir=sessionDir(id);await mkdir(dir,{recursive:true});
  const original=`original.${meta.format==='jpeg'?'jpg':meta.format}`;await writeFile(path.join(dir,original),bytes);
  const normalized=await sharp(bytes,{limitInputPixels:25_000_000}).rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).png().toBuffer();
  await writeFile(path.join(dir,'reference.png'),normalized);const image=await sharp(normalized).metadata();
  const session:LabSession={id,createdAt:new Date().toISOString(),imageUrl:assetUrl(id,'reference.png'),originalUrl:assetUrl(id,original),width:image.width!,height:image.height!,sha256:hash(bytes),referenceDiameter,ringSizeUs,targetMetal};
  await saveSession(session);return Response.json(session,{status:201});
}catch(error){return failure(error);}}
