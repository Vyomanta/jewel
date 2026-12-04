import {primaryEvidence} from '@/lib/vision/primary-evidence';
import {timingSafeEqual,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {z} from 'zod';
import {body,HttpError} from '@/lib/http';
import {assetUrl,bridgeToken,deleteStoreFile,getJob,getSession,hasSessionFile,hash,jobs,listStoreFiles,locked,readSessionFile,readStoreFile,saveJob,saveSession,writeSessionFile,writeStoreFile} from '@/lib/store';
import {nextRelayJob} from '@/lib/relay-queue';
import {requireGate,gatePassed} from '@/lib/pipeline';
import {verifyMetal3d,verifyPixelMask} from '@/lib/vision/stage-verify';
import {generateSemimountImage} from '@/lib/vision/semimount';
import {auditColabSemimount,saveSemimountChunk} from '@/lib/vision/colab-semimount';
export const runtime='nodejs';
export const maxDuration=300;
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
    const payload=z.object({workerProtocol:z.number().int().optional(),semimountRecoveryVersion:z.number().int().min(1).optional(),generationAttempt:z.number().int().min(1).max(5).optional(),action:z.enum(['heartbeat','offline','claim','progress','verify_pixel_mask','verify_semimount','semimount_chunk','generate_semimount','verify_metal_3d','chunk','complete','failed']),jobId:z.string().uuid().optional(),sessionId:z.string().uuid().optional(),leaseId:z.string().uuid().optional(),stage:z.string().max(200).optional(),data:z.string().max(2_600_000).optional(),offset:z.number().int().min(0).max(30*1024*1024).optional(),sha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),report:z.record(z.string(),z.unknown()).optional(),processed:z.string().max(4_350_000).optional(),imageBytes:z.number().int().positive().max(12*1024*1024).optional(),render:z.string().max(3_000_000).optional(),prompt:z.string().max(1800).optional(),error:z.string().max(3000).optional()}).parse(await body(request,4_440_000));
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
    const handle=async()=>{
      if(payload.action==='claim'){
        if(payload.workerProtocol!==2)throw new Error('This app requires the verified pipeline worker. Stop and restart the latest OneClick Colab cell before processing uploads.');
        const all=await jobs();
        if(all.some(j=>j.status==='processing'&&j.startedAt&&Date.now()-Date.parse(j.startedAt)<1200000))return {job:null,message:'A GPU job is already running.'};
        const eligible=all.filter(j=>j.generateOpenSourceSemimount
          ? (payload.semimountRecoveryVersion??0)>=(j.residualRepair?.status==='passed'?2:3)
          : !j.resumeSemimountAttempt);
        const scope={...(payload.jobId?{jobId:payload.jobId}:{}),...(payload.sessionId?{sessionId:payload.sessionId}:{})};
        const job=nextRelayJob(eligible,scope);
        if(!job){
          const waiting=nextRelayJob(all,scope);
          const message=waiting?'A metal image is queued. Stop and rerun the OneClick worker cell to load the update that protects the setting during edits.':'Colab L4 connected and watching for uploads.';
          await touchStatus('ready',message);
          return {job:null,message};
        }
        await touchStatus('processing','Colab L4 is claiming the queued reconstruction.');
        const session=await getSession(job.sessionId);
        if(session.analysisRevision!==job.analysisRevision){job.status='failed';job.error='Analysis revision changed before inference.';await saveJob(job);return {job:null,message:job.error};}
        if(!gatePassed(session.analysisGate,job.analysisRevision)){job.status='failed';job.error='This queued legacy analysis lacks current verification. Re-analyze the photograph before reconstructing.';job.finishedAt=new Date().toISOString();await saveJob(job);return {job:null,message:job.error};}
        job.status='processing';job.startedAt=new Date().toISOString();job.leaseId=randomUUID();job.stage='Colab claimed this test';
        const views=job.mode==='single'?[]:await Promise.all(['front','side','top','rear'].map(async name=>({name,data:(await readSessionFile(session.id,`${name}.png`)).toString('base64')})));
        let sourceFile='reference.png';
        let isSemimount=false;
        if(job.residualRepair?.status==='passed'){
          const accepted=await readSessionFile(session.id,`accepted-semimount-${job.id}.png`);
          requireGate(job.gates?.semimount,'Repaired metal image',hash(accepted));
          await saveJob(job);
          return {job:{...job,primaryCropBox:null,useSemimount:true,isSemimount:true,generateOpenSourceSemimount:false,
            shankStyle:session.analysis?.ring.shankStyle,original:accepted.toString('base64'),views,proxyRevision:session.proxyRevision??null}};
        }
        if(job.mode==='single'&&job.useSemimount){
          sourceFile=job.semimountInputHash?`semimount-${job.semimountInputHash.slice(0,16)}.png`:'semimount.png';
          isSemimount=true;
        }
        const input=await readSessionFile(session.id,sourceFile).catch(async error=>{
          if(isSemimount && !await hasSessionFile(session.id,sourceFile))return null;
          throw error;
        });
        if(!input || job.semimountInputHash && hash(input)!==job.semimountInputHash){
          job.status='failed';job.finishedAt=new Date().toISOString();delete job.leaseId;
          job.error='The selected metal image is missing or has changed. Upload it again before building.';
          await saveJob(job);return {job:null,message:job.error};
        }
        const original=input.toString('base64');
        await saveJob(job);
        return {job:{...job,...(isSemimount?{primaryCropBox:null}:{}),shankStyle:session.analysis?.ring.shankStyle,isSemimount,original,views,proxyRevision:session.proxyRevision??null}};
      }
      if(!payload.jobId||!payload.leaseId)throw new Error('Missing job lease.');
      const job=await getJob(payload.jobId);
      if(job.status!=='processing'||job.leaseId!==payload.leaseId)throw new Error('This job lease is no longer active.');
      if(job.startedAt&&Date.now()-Date.parse(job.startedAt)>1200000)throw new Error('Job deadline exceeded.');
      const session=await getSession(job.sessionId);
      if(session.analysisRevision!==job.analysisRevision)throw new Error('The input revision changed.');
      if(payload.action==='progress'){await touchStatus('processing',payload.stage??'Processing on Colab L4');job.stage=payload.stage??'Processing';await saveJob(job);return {ok:true};}
      if(payload.action==='generate_semimount'){
        if(!gatePassed(session.analysisGate,job.analysisRevision)){job.status='failed';job.error='This queued legacy analysis lacks current verification. Re-analyze the photograph before reconstructing.';job.finishedAt=new Date().toISOString();await saveJob(job);return {job:null,message:job.error};}
        const generated=await generateSemimountImage(session,{hint:payload.prompt??job.semimountPrompt??'Preserve the exact source design'});
        return {ok:true,processed:(await readSessionFile(job.sessionId,'semimount.png')).toString('base64'),model:generated.semimountModel};
      }
      if(payload.action==='verify_pixel_mask'){
        if(!payload.processed)throw new HttpError('Pixel mask verification requires overlay PNG.',400);
        const overlayBytes=Buffer.from(payload.processed,'base64');
        const digest=hash(overlayBytes);
        const attempt=payload.generationAttempt??((job.gates?.mask?.attempt??0)+1);
        if(attempt>3)throw new HttpError('Gate 1 pixel-mask retry limit reached.',409);
        const name=`pixel-mask-proof-${job.id}-${attempt}.png`;
        await writeSessionFile(job.sessionId,name,overlayBytes,'image/png');
        const verdict=await verifyPixelMask(await primaryEvidence(session,await readSessionFile(job.sessionId,'reference.png')),overlayBytes,session.analysis,payload.report??{});
        job.gates={...job.gates,mask:{stage:'mask',status:verdict.pass?'passed':verdict.inconclusive?'inconclusive':'failed',attempt,maxAttempts:3,score:verdict.totalScore,defects:verdict.defects,inputHash:digest,checkedAt:new Date().toISOString(),proofUrl:assetUrl(job.sessionId,name),actionTaken:verdict.correction}};
        await writeSessionFile(job.sessionId,`pixel-mask-verify-${job.id}-${attempt}.json`,JSON.stringify({verdict,report:payload.report??{}},null,2),'application/json');
        job.stage=verdict.pass?`Gate 1 pixel mask approved (${verdict.totalScore}/10)`:`Gate 1 refining pixel mask (${attempt}/3)…`;
        await saveJob(job);
        return {ok:true,verdict};
      }
      if(payload.action==='verify_metal_3d'){
        requireGate(job.gates?.semimount,'Step 3 semi-mount');
        if(!payload.render||!payload.sha256||!payload.report)throw new Error('Metal verification requires render, mesh hash and integrity checks.');
        const rendered=Buffer.from(payload.render,'base64');
        const attempt=(job.gates?.metal3d?.attempt??0)+1;
        if(attempt>4)throw new Error('Gate 3 retry limit reached (requires 9/10). Use a clearer photograph or review the design.');
        const verdict=await verifyMetal3d(await primaryEvidence(session,await readSessionFile(job.sessionId,'reference.png')),await readSessionFile(job.sessionId,`accepted-semimount-${job.id}.png`),rendered,session.analysis?.category??'ring',payload.report);
        const integrity=payload.report.pass===true;
        const passed=verdict.pass&&integrity;
        const name=`metal-proof-${job.id}-${attempt}.png`;
        await writeSessionFile(job.sessionId,name,rendered,'image/png');
        job.gates={...job.gates,metal3d:{stage:'metal3d',status:passed?'passed':verdict.inconclusive?'inconclusive':'failed',attempt,maxAttempts:4,score:verdict.totalScore,defects:[...verdict.defects,...(integrity?[]:['3D geometry integrity failed'])],inputHash:payload.sha256,checkedAt:new Date().toISOString(),proofUrl:assetUrl(job.sessionId,name),actionTaken:verdict.correction}};
        await writeSessionFile(job.sessionId,`metal-verify-${job.id}-${attempt}.json`,JSON.stringify({verdict,integrity:payload.report},null,2),'application/json');
        job.stage=passed?`Gate 3 3D metal approved (${verdict.totalScore}/10)`:`Gate 3 retrying 3D metal (${verdict.totalScore}/10 — needs 9/10)`;await saveJob(job);
        return {ok:true,verdict:{...verdict,pass:passed}};
      }
      if(payload.action==='semimount_chunk'){
        if(!payload.sha256||payload.offset===undefined||!payload.data)throw new HttpError('Missing semi-mount chunk or checksum.',400);
        await saveSemimountChunk(job,payload.sha256,payload.offset,payload.data);
        return {ok:true};
      }
      if(payload.action==='verify_semimount'){
        await touchStatus('processing','Checking the semi-mount against the original photograph.');
        try {
          return await auditColabSemimount(job,session,payload);
        } catch(error) {
          if(error instanceof HttpError)throw error;
          console.error('Semi-mount verification could not read or save evidence',job.id,error instanceof Error?error.name:'unknown error');
          throw new HttpError('The verification service could not read or save the semi-mount evidence. Retry the same image.',503);
        }
      }
      if(payload.action==='failed'){
        job.status='failed';job.error=payload.error??'Colab reconstruction failed.';job.finishedAt=new Date().toISOString();await saveJob(job);
        return {ok:true};
      }
      const chunkPrefix=`jobs/chunks/${job.id}/`;
      if(payload.action==='chunk'){
        const buffer=Buffer.from(payload.data??'','base64');
        if(!buffer.length||buffer.length>1_900_000)throw new Error('Invalid model chunk.');
        const off=payload.offset??0;
        if(off+buffer.length>30*1024*1024)throw new Error('Model too large.');
        const pad=String(off).padStart(10,'0');
        await writeStoreFile(`${chunkPrefix}${pad}.bin`,buffer,'application/octet-stream');
        return {ok:true,offset:off+buffer.length};
      }
      if(!payload.sha256||!payload.report)throw new Error('Missing inference report or model checksum.');
      requireGate(session.analysisGate,'Step 2 analysis',job.analysisRevision);
      requireGate(job.gates?.semimount,'Step 3 semi-mount');
      requireGate(job.gates?.metal3d,'Step 4 metal',payload.sha256);
      if((payload.report.meshIntegrityGate as {pass?:boolean}|undefined)?.pass!==true)throw new Error('Failed 3D integrity cannot complete a job.');
      const name=`metal-${job.id}.glb`;
      const keys=(await listStoreFiles(chunkPrefix)).filter(k=>k.endsWith('.bin')).sort();
      if(!keys.length)throw new Error('Missing uploaded model chunks.');
      const parts=await Promise.all(keys.map(k=>readStoreFile(k)));
      const model=Buffer.concat(parts);
      if(model.length>30*1024*1024||model.length<20||model.toString('ascii',0,4)!=='glTF'||model.readUInt32LE(4)!==2||model.readUInt32LE(8)!==model.length||hash(model)!==payload.sha256)throw new Error('Exported GLB failed integrity checks.');
      await writeSessionFile(job.sessionId,name,model,'model/gltf-binary');
      await Promise.all(keys.map(k=>deleteStoreFile(k).catch(()=>{})));
      if(payload.processed){
        const data=Buffer.from(payload.processed,'base64');
        const clean=await sharp(data,{limitInputPixels:2_000_000}).png().toBuffer();
        const processedName=`processed-${job.id}.png`;
        await writeSessionFile(job.sessionId,processedName,clean,'image/png');
        if(job.generateOpenSourceSemimount){
          await writeSessionFile(job.sessionId,'semimount.png',clean,'image/png');
          session.semimountUrl=assetUrl(job.sessionId,processedName);
          session.semimountModel=job.residualRepair?.status==='passed'?'FLUX.2 with locally inferred seat interiors':'FLUX.2-klein-4B (Colab L4, Apache 2.0)';
          session.semimountRevision=hash(clean).slice(0,16);
          await saveSession(session);
        }
      }
      const report={...payload.report,inputRevision:job.analysisRevision,mode:job.mode,modelSha256:payload.sha256,jobId:job.id};
      await writeSessionFile(job.sessionId,`report-${job.id}.json`,JSON.stringify(report,null,2),'application/json');
      job.status='completed';job.finishedAt=new Date().toISOString();job.modelUrl=assetUrl(job.sessionId,name);job.report=report;job.stage='Mesh generated — inspect geometry';await saveJob(job);
      return {ok:true,modelUrl:job.modelUrl};
    };
    const result=payload.action==='claim'||payload.action==='complete'?await locked(handle):await handle();
    return Response.json(result,{headers,status:'pending' in result?202:200});
  }catch(e){
    const status=e instanceof HttpError?e.status:e instanceof z.ZodError?400:e instanceof SyntaxError?400:e instanceof Error&&e.message==='Request too large.'?413:400;
    const message=e instanceof z.ZodError?'Invalid bridge fields: '+e.issues.map(i=>i.path.join('.')+' '+i.message).join(', '):e instanceof Error?e.message:'Bridge request failed.';
    return Response.json({error:message,retryable:[429,502,503,504].includes(status)},{status,headers});
  }
}
