import {readFile,mkdir,writeFile} from 'node:fs/promises';
import sharp from 'sharp';
import {GoogleGenAI} from '@google/genai';
import {requestVision,visionModelCandidates} from '../../apps/web/src/lib/vision-request';

for(const line of (await readFile('apps/web/.env.local','utf8')).split(/\r?\n/)){const m=line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);if(m&&!process.env[m[1]!])process.env[m[1]!]=m[2]!.replace(/^['"]|['"]$/g,'');}
const id='224387b6-eccc-41b8-9ecf-e8454e52ab81';
const input=Buffer.from(await(await fetch(`https://jewel-puce-ten.vercel.app/api/assets/${id}/reference.png`)).arrayBuffer());
const image=await sharp(input).resize(768,768,{fit:'inside'}).jpeg({quality:88}).toBuffer();
const candidates=visionModelCandidates(process.env.GEMINI_MODEL!,process.env.GEMINI_FALLBACK_MODEL);
const attempts:Array<{model:string;status:number|null}>=[];
const ai=new GoogleGenAI({apiKey:process.env.GEMINI_API_KEY,httpOptions:{timeout:45000,retryOptions:{attempts:1}}});
let model=candidates[0]!;
let result:unknown;
try{
  const response=await requestVision(async n=>{model=candidates[n]!;return ai.models.generateContent({model,contents:[{role:'user',parts:[{text:'Inspect this jewelry photograph. Return JSON with category, settingDescription and visibleFocalStoneCuts. Describe only visible evidence.'},{inlineData:{mimeType:'image/jpeg',data:image.toString('base64')}}]}],config:{responseMimeType:'application/json',maxOutputTokens:400,temperature:0}});},undefined,{hasFallbackModel:true,maxAttempts:candidates.length,onFailure:error=>{attempts.push({model,status:(error as {status?:number}).status??null});}});
  result={model,attempts,text:response.text,usage:response.usageMetadata};
}catch(e){result={attempts,error:{status:(e as {status?:number}).status??null,message:String((e as Error).message).replaceAll(process.env.GEMINI_API_KEY!,'[redacted]')}};}
const out=`artifacts/pipeline-recovery/${id}`;await mkdir(out,{recursive:true});await writeFile(`${out}/provider-probe.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
