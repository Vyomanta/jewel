import {timingSafeEqual,randomUUID} from 'node:crypto';
import {readFile,appendFile,stat,rename} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {z} from 'zod';
import {body} from '@/lib/http';
import {assetUrl,bridgeToken,deleteStoreFile,getJob,getSession,hasSessionFile,hash,jobPath,jobs,listStoreFiles,locked,readSessionFile,readStoreFile,saveJob,saveSession,sessionDir,useBlobStorage,writeSessionFile,writeStoreFile} from '@/lib/store';
import {nextRelayJob} from '@/lib/relay-queue';
import {verifySemimountImage} from '@/lib/vision/flux-verify';
export const runtime='nodejs';
let lastStatusPhase='';
let lastStatusWriteMs=0;
function cors(request:Request){
  const origin=request.headers.get('origin');
  if(origin){const u=new URL(origin);if(u.protocol!=='https:'||!(u.hostname==='colab.research.google.com'||u.hostname.endsWith('.googleusercontent.com')))throw new Error('Unsupported notebook origin.');}
  return {'Access-Control-Allow-Origin':origin??'https://colab.research.google.com','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, X-Jewel-Token','Access-Control-Allow-Private-Network':'true','Vary':'Origin','Cache-Control':'no-store'};
}
export async function OPTIONS(request:Request){try{return new Response(null,{status:204,headers:cors(request)});}catch{return new Response(null,{status:403});}}
export async function POST(request:Request){
  let headers:Record<string,string>={};
  try{
    headers=cors(request);const token=await bridgeToken(),provided=request.headers.get('x-jewel-token')??'';
    if(provided.length!==token.length||!timingSafeEqual(Buffer.from(provided),Buffer.from(token)))return Response.json({error:'Invalid local bridge token.'},{status:401,headers});
    const payload=z.object({action:z.enum(['heartbeat','offline','claim','progress','verify_semimount','chunk','complete','failed']),jobId:z.string().uuid().optional(),sessionId:z.string().uuid().optional(),leaseId:z.string().uuid().optional(),stage:z.string().max(200).optional(),data:z.string().max(500000).optional(),offset:z.number().int().min(0).optional(),sha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),report:z.record(z.string(),z.unknown()).optional(),processed:z.string().max(3_000_000).optional(),prompt:z.string().max(1800).optional(),error:z.string().max(3000).optional()}).parse(await body(request,4*1024*1024));
    const touchStatus=async(phase:'ready'|'processing'|'offline',message:string,force=false)=>{
      const now=Date.now();
      if(!force&&phase===lastStatusPhase&&now-lastStatusWriteMs<30_000)return;
      lastStatusPhase=phase;
      lastStatusWriteMs=now;
      await writeStoreFile('relay-status.json',JSON.stringify({phase,message,updatedAt:phase==='offline'?0:now/1000,mode:'automatic',scope:{}}),'application/json').catch(()=>{});
    };
    if(payload.action==='heartbeat'){
      await touchStatus('ready',payload.stage??'Colab L4 connected directly.',true);
      // Fresh worker startup ("ONLINE"): release any orphaned `processing` job from a previous stopped Colab run
      // so restarting the Colab cell immediately picks up queued jobs instead of waiting 20 minutes!
      if(payload.stage&&/ONLINE/i.test(payload.stage)){
        await locked(async()=>{
          const all=await jobs();
          for(const j of all){
            if(j.status==='processing'){
              j.status='failed';
              j.error='Previous Colab worker restarted before this job completed.';
              j.finishedAt=new Date().toISOString();
              await saveJob(j);
            }
          }
        });
      }
      return Response.json({ok:true},{headers});
    }
    if(payload.action==='offline'){
      await touchStatus('offline',payload.stage??'Colab L4 worker stopped.',true);
      // Cleanly release any in-flight `processing` job so the queue is never blocked for 20 minutes
      await locked(async()=>{
        const all=await jobs();
        for(const j of all){
          if(j.status==='processing'){
            j.status='failed';
            j.error='Colab worker was stopped before this job completed.';
            j.finishedAt=new Date().toISOString();
            await saveJob(j);
          }
        }
      });
      return Response.json({ok:true},{headers});
    }
    const result=await locked(async()=>{
      if(payload.action==='claim'){
        await touchStatus('ready','Colab L4 connected and watching for uploads.');
        const all=await jobs();
        if(all.some(j=>j.status==='processing'&&j.startedAt&&Date.now()-Date.parse(j.startedAt)<1200000))return {job:null,message:'A GPU job is already running.'};
        const job=nextRelayJob(all,{...(payload.jobId?{jobId:payload.jobId}:{}),...(payload.sessionId?{sessionId:payload.sessionId}:{})});
        if(!job)return {job:null,message:'No queued test. Queue a reconstruction in the app first.'};
        const session=await getSession(job.sessionId);
        if(session.analysisRevision!==job.analysisRevision){job.status='failed';job.error='Analysis revision changed before inference.';await saveJob(job);return {job:null,message:job.error};}
        job.status='processing';job.startedAt=new Date().toISOString();job.leaseId=randomUUID();job.stage='Colab claimed this test';await saveJob(job);
        const views=job.mode==='single'?[]:await Promise.all(['front','side','top','rear'].map(async name=>({name,data:(await readSessionFile(session.id,`${name}.png`)).toString('base64')})));
        let sourceFile='reference.png';
        let isSemimount=false;
        if(job.mode==='single'&&job.useSemimount&&await hasSessionFile(session.id,'semimount.png')){
          sourceFile='semimount.png';isSemimount=true;
        }
        return {job:{...job,isSemimount,original:(await readSessionFile(session.id,sourceFile)).toString('base64'),views,proxyRevision:session.proxyRevision??null}};
      }
      if(!payload.jobId||!payload.leaseId)throw new Error('Missing job lease.');
      const job=await getJob(payload.jobId);
      if(job.status!=='processing'||job.leaseId!==payload.leaseId)throw new Error('This job lease is no longer active.');
      if(job.startedAt&&Date.now()-Date.parse(job.startedAt)>1200000)throw new Error('Job deadline exceeded.');
      const session=await getSession(job.sessionId);
      if(session.analysisRevision!==job.analysisRevision)throw new Error('The input revision changed.');
      if(payload.action==='progress'){await touchStatus('processing',payload.stage??'Processing on Colab L4');job.stage=payload.stage??'Processing';await saveJob(job);return {ok:true};}
      if(payload.action==='verify_semimount'){
        if(!payload.processed)throw new Error('Missing semi-mount image for Gate 1 verification.');
        await touchStatus('processing','Gate 1 Vision Audit: verifying 2D semi-mount before 3D...');
        const origBuf=await readSessionFile(job.sessionId,'reference.png');
        const semiBuf=Buffer.from(payload.processed,'base64');
        const usedPrompt=payload.prompt??job.semimountPrompt??'';
        const verdict=await verifySemimountImage(origBuf,semiBuf,usedPrompt,session.analysis?.category??'ring');
        await writeSessionFile(job.sessionId,`gate1-verify-${job.id}.json`,JSON.stringify({...verdict,verifiedAt:new Date().toISOString()},null,2),'application/json');
        job.stage=verdict.pass?`Gate 1 PASS (${verdict.totalScore}/10) — starting TRELLIS.2 3D`:`Gate 1 scored ${verdict.totalScore}/10 — auto-retrying FLUX.2 with surgical prompt`;
        await saveJob(job);
        return {ok:true,verdict};
      }
      if(payload.action==='failed'){job.status='failed';job.error=payload.error??'Colab reconstruction failed.';job.finishedAt=new Date().toISOString();await saveJob(job);return {ok:true};}
      const chunkPrefix=`jobs/chunks/${job.id}/`;
      if(payload.action==='chunk'){
        const buffer=Buffer.from(payload.data??'','base64');if(!buffer.length||buffer.length>300000)throw new Error('Invalid model chunk.');
        const off=payload.offset??0;
        if(useBlobStorage()){
          const pad=String(off).padStart(10,'0');
          await writeStoreFile(`${chunkPrefix}${pad}.bin`,buffer,'application/octet-stream');
          return {ok:true,offset:off+buffer.length};
        }
        const part=jobPath(job.id).replace(/\.json$/,'.model.part');
        let length=0;try{length=(await stat(part)).size;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
        if(length!==off||length+buffer.length>30*1024*1024)throw new Error('Unexpected model offset or model too large.');
        await appendFile(part,buffer);return {ok:true,offset:length+buffer.length};
      }
      if(!payload.sha256||!payload.report)throw new Error('Missing inference report or model checksum.');
      let model:Buffer;
      const name=`metal-${job.id}.glb`;
      if(useBlobStorage()){
        const keys=(await listStoreFiles(chunkPrefix)).filter(k=>k.endsWith('.bin')).sort();
        const parts=await Promise.all(keys.map(k=>readStoreFile(k)));
        model=Buffer.concat(parts);
        if(model.length<20||model.toString('ascii',0,4)!=='glTF'||model.readUInt32LE(4)!==2||model.readUInt32LE(8)!==model.length||hash(model)!==payload.sha256)throw new Error('Exported GLB failed integrity checks.');
        await writeSessionFile(job.sessionId,name,model,'model/gltf-binary');
        await Promise.all(keys.map(k=>deleteStoreFile(k).catch(()=>{})));
      }else{
        const part=jobPath(job.id).replace(/\.json$/,'.model.part');
        model=await readFile(part);
        if(model.length<20||model.toString('ascii',0,4)!=='glTF'||model.readUInt32LE(4)!==2||model.readUInt32LE(8)!==model.length||hash(model)!==payload.sha256)throw new Error('Exported GLB failed integrity checks.');
        await rename(part,path.join(sessionDir(job.sessionId),name));
      }
      if(payload.processed){
        const data=Buffer.from(payload.processed,'base64');
        const clean=await sharp(data,{limitInputPixels:2_000_000}).png().toBuffer();
        const processedName=`processed-${job.id}.png`;
        await writeSessionFile(job.sessionId,processedName,clean,'image/png');
        if(job.generateOpenSourceSemimount){
          await writeSessionFile(job.sessionId,'semimount.png',clean,'image/png');
          session.semimountUrl=assetUrl(job.sessionId,processedName);
          session.semimountModel='FLUX.2-klein-4B (Colab L4, Apache 2.0)';
          session.semimountRevision=hash(clean).slice(0,16);
          await saveSession(session);
        }
      }
      const report={...payload.report,inputRevision:job.analysisRevision,mode:job.mode,modelSha256:payload.sha256,jobId:job.id};
      await writeSessionFile(job.sessionId,`report-${job.id}.json`,JSON.stringify(report,null,2),'application/json');
      job.status='completed';job.finishedAt=new Date().toISOString();job.modelUrl=assetUrl(job.sessionId,name);job.report=report;job.stage='Mesh generated — inspect geometry';await saveJob(job);
      return {ok:true,modelUrl:job.modelUrl};
    });
    return Response.json(result,{headers});
  }catch(e){return Response.json({error:e instanceof z.ZodError?'Invalid bridge payload.':e instanceof Error?e.message:'Bridge request failed.'},{status:400,headers});}
}
